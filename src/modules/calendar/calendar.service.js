import CalendarEvent from "./calendar.model.js";
import User from "../users/users.model.js";
import Notification from "../notifications/notifications.model.js";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { HttpError } from "../../shared/errors/AppError.js";
import { dateField, enumField, optionalString, pagePermission, text } from "../../shared/utils/validators.js";
import { pagination } from "../../shared/utils/pagination.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";
import { localDateTimeParts } from "../../shared/utils/dateTime.js";

function audienceFilter(user) {
  if (user.role !== "staff") return {};
  const identities = [user.department, user.employeeId].filter(Boolean).map(value => new RegExp(`^${String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"));
  return { $or: [
    { audience: { $in: ["All employees", "Staff", "Organization-wide"] } },
    ...(identities.length ? [{ audience: { $ne: "Other", $in: identities } }, { audience: "Other", customAudience: { $in: identities } }] : [])
  ] };
}

function eventSnapshot(event) {
  return Object.fromEntries(["title", "description", "category", "customCategory", "startDate", "endDate", "startTime", "endTime", "allDay", "status", "audience", "customAudience", "scheduledAt"].map(key => [key, event[key] ?? null]));
}

function eventRevision(event) {
  return createHash("sha256").update(JSON.stringify(eventSnapshot(event))).digest("hex").slice(0, 24);
}

export async function notifyEligibleStaff(event, revision, { UserModel = User, NotificationModel = Notification } = {}) {
  try {
    const staff = await UserModel.find({ role: "staff", status: "active" }).select("_id department employeeId").lean();
    const audience = String(event.audience || "").trim().toLocaleLowerCase();
    const broadAudiences = new Set(["all employees", "staff", "organization-wide"]);
    const selectedAudience = audience === "other" ? String(event.customAudience || "").trim().toLocaleLowerCase() : audience;
    const recipients = staff.filter(user => broadAudiences.has(audience) || [user.department, user.employeeId].some(value => value && String(value).trim().toLocaleLowerCase() === selectedAudience));
    const category = event.category === "Other" ? event.customCategory : event.category;
    const eventDates = event.startDate === event.endDate ? event.startDate : `${event.startDate} – ${event.endDate}`;
    const description = String(event.description || "").trim();
    const action = revision === "cancelled" ? "has been cancelled" : revision === "published" ? "has been published" : "has been updated";
    const body = [`${event.title} ${action}.`, `Category: ${category || "Event"}`, `Date: ${eventDates}`, ...(description ? [`Description: ${description}`] : [])].join("\n");
    const title = revision === "cancelled" ? "Calendar event cancelled" : revision === "published" ? "New calendar event" : "Calendar event updated";
    for (const user of recipients) {
      const dedupeKey = `calendar:${user._id}:${event._id}:${revision}`;
      try {
        await NotificationModel.create({ employeeId: user._id, title, body, kind: "calendar", relatedEntityId: event._id, relatedEntityType: "CalendarEvent", actionUrl: "/calendar", dedupeKey });
      } catch (error) { if (error?.code !== 11000) throw error; }
    }
  } catch (error) {
    process.stderr.write(`Staff calendar notification creation failed: ${error.message}\n`);
  }
}

export async function publishDueCalendarEvents(now = new Date()) {
  const candidates = await CalendarEvent.find({ status: "Scheduled", scheduledAt: { $lte: now } }).select("_id title").lean();
  let count = 0;
  for (const candidate of candidates) {
    const event = await CalendarEvent.findOneAndUpdate({ _id: candidate._id, status: "Scheduled", scheduledAt: { $lte: now } }, { $set: { status: "Published", publishedAt: now } }, { new: true });
    if (!event) continue;
    count += 1;
    await notifyAdmins({ kind: "calendar", title: "Scheduled Calendar Event Published", body: `${event.title} is now published to eligible employees.`, relatedEntityId: event._id, relatedEntityType: "CalendarEvent", actionUrl: "/calendar", dedupeKey: `calendar:${event._id}:auto-published` });
    await notifyEligibleStaff(event, "published");
  }
  if (count) process.stdout.write(`Published ${count} scheduled calendar event(s).\n`);
  return count;
}

export async function getCalendarEvents(user, query) {
  if (user.role !== "staff" && !pagePermission(user, "calendar")) throw new HttpError(403, "FORBIDDEN", "This action is not included in your page permissions.");
  const { page, limit, skip } = pagination(query);
  const filter = { ...audienceFilter(user) };
  if (user.role === "staff") filter.status = "Published";
  else if (query.status) {
    const status = String(query.status).toLowerCase();
    filter.status = enumField(status.charAt(0).toUpperCase() + status.slice(1), "status", ["Draft", "Scheduled", "Published", "Cancelled"]);
  }
  if (query.from || query.to) {
    filter.$and = [];
    if (query.from) filter.$and.push({ endDate: { $gte: dateField(query.from, "from") } });
    if (query.to) filter.$and.push({ startDate: { $lte: dateField(query.to, "to") } });
  }
  const [data, total] = await Promise.all([CalendarEvent.find(filter).sort({ startDate: 1 }).skip(skip).limit(limit).lean(), CalendarEvent.countDocuments(filter)]);
  return { data: data.map(item => ({ ...item, status: ({ draft: "Draft", scheduled: "Scheduled", published: "Published", cancelled: "Cancelled" })[String(item.status).toLowerCase()] || "Draft" })), pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

export function eventInput(input, partial = false, { existingStartDate = "" } = {}) {
  const result = {};
  const fields = ["title", "description", "category", "customCategory", "startDate", "endDate", "startTime", "endTime", "allDay", "status", "audience", "customAudience", "scheduledAt"];
  const rejectedFields = Object.keys(input).filter(key => !fields.includes(key));
  if (rejectedFields.length) {
    const safeNames = rejectedFields.slice(0, 20).map(key => /^[A-Za-z_$][\w$.-]{0,63}$/.test(key) ? key : "<nonstandard field name>");
    const remaining = rejectedFields.length > safeNames.length ? ` and ${rejectedFields.length - safeNames.length} more` : "";
    throw new HttpError(400, "INVALID_FIELD", `Unknown or protected event fields were submitted: ${safeNames.join(", ")}${remaining}.`);
  }
  const set = (key, fn) => { if (!partial || key in input) result[key] = fn(input[key]); };
  set("title", value => text(value, "title", { max: 160 }));
  set("description", value => optionalString(value, "description", 5000));
  set("category", value => enumField(value || "Other", "category", ["Company", "People", "Training", "Holiday", "Other", "Team", "Meeting", "Workshop"]));
  set("customCategory", value => optionalString(value, "custom category", 120));
  set("startDate", value => dateField(value, "start date"));
  set("endDate", value => dateField(value, "end date"));
  const timeField = field => value => {
    const time = optionalString(value, field, 5);
    if (time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(400, "INVALID_TIME", `${field} must use HH:mm.`);
    return time;
  };
  set("startTime", timeField("start time"));
  set("endTime", timeField("end time"));
  set("allDay", value => { if (typeof value !== "boolean") throw new HttpError(400, "INVALID_FIELD", "allDay must be true or false."); return value; });
  set("status", value => enumField(value || "Draft", "status", ["Draft", "Scheduled", "Published", "Cancelled"]));
  set("scheduledAt", value => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new HttpError(400, "INVALID_SCHEDULE", "Choose a valid publication date and time.");
    return date;
  });
  set("audience", value => {
    const audience = text(value || "All employees", "audience", { max: 120 });
    if (["Admin", "Admins", "Admin-only", "Admins only"].includes(audience)) return "Admins";
    if (["All employees", "Staff", "Organization-wide"].includes(audience)) return audience;
    if (!/^[\p{L}\p{N} ._'-]{1,120}$/u.test(audience)) throw new HttpError(400, "INVALID_AUDIENCE", "Audience must be a valid department, employee ID, or supported audience.");
    return audience;
  });
  set("customAudience", value => optionalString(value, "custom audience", 120));
  if (result.category === "Other" && !result.customCategory?.trim() && (!partial || "category" in input || "customCategory" in input)) throw new HttpError(400, "CUSTOM_CATEGORY_REQUIRED", "Enter a custom category when Other is selected.");
  if (result.audience === "Other" && !result.customAudience?.trim() && (!partial || "audience" in input || "customAudience" in input)) throw new HttpError(400, "CUSTOM_AUDIENCE_REQUIRED", "Enter a custom audience when Other is selected.");
  if (result.status === "Scheduled" && (!result.scheduledAt || result.scheduledAt <= new Date())) throw new HttpError(400, "INVALID_SCHEDULE", "Scheduled publication must be in the future.");
  if (result.status && result.status !== "Scheduled") result.scheduledAt = null;
  // publishedAt is server-managed metadata. Only add it while validating a
  // create/full event; partial update validation must remain an editable-field
  // patch and must not feed generated metadata into the strict full validator.
  if (!partial && result.status === "Published") result.publishedAt = new Date();
  if (result.startDate && result.endDate && result.endDate < result.startDate) throw new HttpError(400, "INVALID_RANGE", "Event end date must not precede its start date.");
  const today = localDateTimeParts(new Date(), "Asia/Kolkata").date;
  if (result.startDate && result.startDate < today) throw new HttpError(400, "PAST_EVENT_DATE", "Events cannot be created for past dates. Please select today or a future date.");
  if (!result.allDay && result.startTime && result.endTime && result.endTime < result.startTime && result.startDate === result.endDate) throw new HttpError(400, "INVALID_RANGE", "Event end time must follow its start time.");
  return result;
}

export async function createCalendarEvent(user, input, { requestKey = "", EventModel = CalendarEvent, audit = writeAudit, notifyAdmin = notifyAdmins, notifyStaff = notifyEligibleStaff } = {}) {
  if (requestKey && !/^[\w:-]{16,100}$/.test(requestKey)) throw new HttpError(400, "INVALID_IDEMPOTENCY_KEY", "The event submission key is invalid.");
  if (requestKey) {
    const existing = await EventModel.findOne({ createdBy: user._id, createRequestKey: requestKey });
    if (existing) return { event: existing, created: false };
  }
  let event;
  try { event = await EventModel.create({ ...eventInput(input), ...(requestKey ? { createRequestKey: requestKey } : {}), createdBy: user._id }); }
  catch (error) {
    if (error?.code !== 11000 || !requestKey) throw error;
    const existing = await EventModel.findOne({ createdBy: user._id, createRequestKey: requestKey });
    if (!existing) throw error;
    return { event: existing, created: false };
  }
  await audit(user._id, "calendar.created", "CalendarEvent", event._id, { status: event.status });
  await notifyAdmin({ kind: "calendar", title: "New Calendar Event", body: `${event.title} was created with ${event.status.toLowerCase()} status.`, relatedEntityId: event._id, relatedEntityType: "CalendarEvent", actionUrl: "/calendar", dedupeKey: `calendar:${event._id}:created` });
  if (event.status === "Published") await notifyAdmin({ kind: "calendar", title: "Calendar Event Published", body: `${event.title} is now published to eligible employees.`, relatedEntityId: event._id, relatedEntityType: "CalendarEvent", actionUrl: "/calendar", dedupeKey: `calendar:${event._id}:published` });
  if (event.status === "Published") await notifyStaff(event, "published");
  return { event, created: true };
}

export async function updateCalendarEvent(user, eventId, input, { EventModel = CalendarEvent, audit = writeAudit, notifyAdmin = notifyAdmins, notifyStaff = notifyEligibleStaff } = {}) {
  if (!mongoose.isValidObjectId(eventId)) throw new HttpError(400, "INVALID_ID", "Calendar event ID is invalid.");
  const event = await EventModel.findById(eventId);
  if (!event) throw new HttpError(404, "EVENT_NOT_FOUND", "Calendar event not found.");
  const today = localDateTimeParts(new Date(), "Asia/Kolkata").date;
  if (event.endDate < today) throw new HttpError(409, "PAST_EVENT_PROTECTED", "Past calendar events are read-only.");
  const previousStatus = event.status;
  const previousEvent = { ...(event.toObject?.() ?? event) };
  const previousSnapshot = eventSnapshot(event);
  const updates = eventInput(input, true, { existingStartDate: event.startDate });
  const previousPublishedAt = event.publishedAt;
  Object.assign(event, eventInput({
    title: event.title, description: event.description, category: event.category, customCategory: event.customCategory,
    startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, endTime: event.endTime,
    allDay: event.allDay, status: event.status, audience: event.audience, customAudience: event.customAudience, scheduledAt: event.scheduledAt, ...updates
  }, false, { existingStartDate: event.startDate }));
  if (event.status === "Published" && previousPublishedAt) event.publishedAt = previousPublishedAt;
  const changed = JSON.stringify(previousSnapshot) !== JSON.stringify(eventSnapshot(event));
  await event.save();
  await audit(user._id, "calendar.updated", "CalendarEvent", event._id, { status: event.status });
  const becamePublished = updates.status === "Published" && event.status === "Published" && previousPublishedAt == null;
  await notifyAdmin({ kind: "calendar", title: becamePublished ? "Calendar Event Published" : "Calendar Event Updated", body: becamePublished ? `${event.title} is now published to eligible employees.` : `${event.title} was updated.`, relatedEntityId: event._id, relatedEntityType: "CalendarEvent", actionUrl: "/calendar", dedupeKey: `calendar:${event._id}:updated:${event.updatedAt.getTime()}` });
  if (event.status === "Published" && changed) {
    const revision = previousStatus === "Published" ? `updated:${eventRevision(event)}` : `published:${eventRevision(event)}`;
    await notifyStaff(event, revision);
  }
  if (updates.status === "Cancelled" && ["Published", "Cancelled"].includes(previousStatus)) {
    const cancellationEvent = previousStatus === "Published" ? previousEvent : event;
    await notifyStaff(cancellationEvent, "cancelled");
  }
  return event;
}

export async function deleteCalendarEvent(user, eventId, { EventModel = CalendarEvent, audit = writeAudit, notifyAdmin = notifyAdmins, notifyStaff = notifyEligibleStaff } = {}) {
  if (!mongoose.isValidObjectId(eventId)) throw new HttpError(400, "INVALID_ID", "Calendar event ID is invalid.");
  const event = await EventModel.findById(eventId);
  if (!event) throw new HttpError(404, "EVENT_NOT_FOUND", "Calendar event not found.");
  const today = localDateTimeParts(new Date(), "Asia/Kolkata").date;
  if (event.endDate < today) throw new HttpError(409, "PAST_EVENT_PROTECTED", "Past calendar events cannot be deleted.");
  await event.deleteOne();
  await audit(user._id, "calendar.deleted", "CalendarEvent", event._id);
  if (event.status === "Published") await notifyStaff(event, "cancelled");
  await notifyAdmin({ kind: "calendar", title: "Calendar Event Deleted", body: `${event.title} was removed from the shared calendar.`, relatedEntityId: event._id, relatedEntityType: "CalendarEvent", actionUrl: "/calendar", dedupeKey: `calendar:${event._id}:deleted` });
}
