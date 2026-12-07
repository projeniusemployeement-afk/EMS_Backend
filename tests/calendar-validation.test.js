import test from "node:test";
import assert from "node:assert/strict";
import { deleteCalendarEvent, eventInput, notifyEligibleStaff, updateCalendarEvent } from "../src/modules/calendar/calendar.service.js";
import { localDateTimeParts } from "../src/shared/utils/dateTime.js";
import { calendarEventRequest } from "../../Admin-Portal/src/utils/calendarUtils.js";
import { requirePermission, requireRoles } from "../src/shared/middleware/authentication.js";

const today = localDateTimeParts(new Date(), "Asia/Kolkata").date;
const shiftDate = (value, days) => { const date = new Date(`${value}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); };
const event = {
  title: "Company meeting", description: "Quarterly update", category: "Company", customCategory: "",
  startDate: today, endDate: today, startTime: "10:00", endTime: "11:00",
  allDay: false, status: "Published", audience: "Organization-wide", customAudience: ""
};

test("calendar input preserves event fields and supports all publication statuses", () => {
  const result = eventInput(event);
  assert.equal(result.title, event.title);
  assert.equal(result.category, "Company");
  assert.equal(result.status, "Published");
  assert.ok(result.publishedAt instanceof Date);
  assert.equal(eventInput({ ...event, status: "Draft" }).status, "Draft");
  assert.equal(eventInput({ ...event, status: "Cancelled" }).status, "Cancelled");
  assert.equal(eventInput({ ...event, status: "Scheduled", scheduledAt: new Date(Date.now() + 60000).toISOString() }).status, "Scheduled");
  assert.equal(eventInput({ ...event, audience: "Staff" }).audience, "Staff");
  assert.equal(eventInput({ ...event, audience: "Admins" }).audience, "Admins");
});

test("calendar input rejects past dates, invalid ranges, times, statuses, and protected fields", () => {
  for (const past of [shiftDate(today, -1), shiftDate(today, -2)]) assert.throws(() => eventInput({ ...event, startDate: past, endDate: past }), /past dates/);
  assert.equal(eventInput({ ...event, startDate: today, endDate: today }).startDate, today);
  assert.equal(eventInput({ ...event, startDate: shiftDate(today, 1), endDate: shiftDate(today, 1) }).startDate, shiftDate(today, 1));
  assert.throws(() => eventInput({ ...event, startDate: shiftDate(today, 1), endDate: today }), /end date/);
  assert.throws(() => eventInput({ ...event, startTime: "25:00" }), /HH:mm/);
  assert.throws(() => eventInput({ ...event, status: "Pending" }), /status/);
  assert.throws(() => eventInput({ ...event, priority: "High" }), /Unknown or protected/);
  assert.throws(() => eventInput({ ...event, createdBy: "forged" }), /Unknown or protected/);
});

test("historical event dates are rejected even when preserving their original date", () => {
  const historicalStart = "2020-01-10";
  assert.throws(() => eventInput({ ...event, startDate: historicalStart, endDate: historicalStart }, false, { existingStartDate: historicalStart }), /past dates/);
  assert.throws(() => eventInput({ ...event, startDate: "2019-12-31", endDate: "2020-01-10" }, false, { existingStartDate: historicalStart }), /past dates/);
});

test("custom categories and audiences require values and scheduled times must be future dated", () => {
  assert.throws(() => eventInput({ ...event, category: "Other" }), /custom category/);
  assert.equal(eventInput({ ...event, category: "Other", customCategory: "Town Hall" }).customCategory, "Town Hall");
  assert.throws(() => eventInput({ ...event, audience: "Other" }), /custom audience/);
  assert.equal(eventInput({ ...event, audience: "Other", customAudience: "Design" }).customAudience, "Design");
  assert.throws(() => eventInput({ ...event, status: "Scheduled", scheduledAt: new Date(Date.now() - 1000).toISOString() }), /future/);
});

test("calendar creation accepts every editable field and stores optional custom and schedule values", () => {
  const scheduledAt = new Date(Date.now() + 60_000).toISOString();
  const result = eventInput({
    ...event,
    category: "Other", customCategory: "Town Hall",
    audience: "Other", customAudience: "Design",
    status: "Scheduled", scheduledAt, allDay: true,
    startTime: "", endTime: "", description: "Company update"
  });
  assert.equal(result.customCategory, "Town Hall");
  assert.equal(result.customAudience, "Design");
  assert.equal(result.allDay, true);
  assert.equal(result.description, "Company update");
  assert.equal(result.scheduledAt.toISOString(), new Date(scheduledAt).toISOString());
  assert.equal(eventInput({ ...event, status: "Draft", scheduledAt: null }).scheduledAt, null);
});

test("calendar input supports partial updates while validating submitted fields", () => {
  assert.deepEqual(eventInput({ status: "Draft" }, true), { status: "Draft", scheduledAt: null });
  assert.throws(() => eventInput({ status: "Pending" }, true), /status/);
});

test("calendar drafts do not trigger Staff notifications and unauthorized roles or permissions are rejected", async () => {
  const { createCalendarEvent } = await import("../src/modules/calendar/calendar.service.js");
  const user = { _id: "admin-id", role: "super_admin" };
  const today = localDateTimeParts(new Date(), "Asia/Kolkata").date;
  let staffNotified = false;
  await createCalendarEvent(user, { title: "Draft holiday", category: "Holiday", startDate: today, endDate: today, status: "Draft", allDay: true, audience: "All employees" }, {
    EventModel: { create: async input => ({ ...input, _id: "draft-id" }) }, audit: async () => {}, notifyAdmin: async () => {}, notifyStaff: async () => { staffNotified = true; }
  });
  assert.equal(staffNotified, false);
  let publishedAudience;
  await createCalendarEvent(user, { title: "Published holiday", category: "Holiday", startDate: today, endDate: today, status: "Published", allDay: true, audience: "Engineering" }, {
    EventModel: { create: async input => ({ ...input, _id: "published-id" }) }, audit: async () => {}, notifyAdmin: async () => {}, notifyStaff: async savedEvent => { publishedAudience = savedEvent.audience; }
  });
  assert.equal(publishedAudience, "Engineering");
  let roleError;
  requireRoles("admin", "super_admin")({ user: { role: "staff" } }, {}, error => { roleError = error; });
  assert.equal(roleError.status, 403);
  let permissionError;
  requirePermission("calendar")({ user: { role: "admin", permissions: { calendar: false } } }, {}, error => { permissionError = error; });
  assert.equal(permissionError.status, 403);
});

test("calendar updates reject invalid IDs and persist edits to the selected event", async () => {
  const { default: mongoose } = await import("mongoose");
  const id = new mongoose.Types.ObjectId();
  const stored = {
    _id: id, title: "Before", description: "", category: "Company", customCategory: "",
    startDate: shiftDate(today, 1), endDate: shiftDate(today, 1), startTime: "10:00", endTime: "11:00",
    allDay: false, status: "Draft", audience: "All employees", customAudience: "", scheduledAt: null,
    publishedAt: null, createdBy: "original-creator", createdAt: "original-created", updatedAt: new Date(), async save() { this.updatedAt = new Date(); }
  };
  const savedIds = [];
  const deps = {
    EventModel: { findById: async eventId => { savedIds.push(String(eventId)); return String(eventId) === String(id) ? stored : null; } },
    audit: async () => {}, notifyAdmin: async () => {}, notifyStaff: async () => {}
  };
  await assert.rejects(updateCalendarEvent({ _id: "admin" }, "not-an-id", { title: "Changed" }, deps), error => error.code === "INVALID_ID");
  const request = calendarEventRequest({ _id: String(id), id: String(id), title: "After", description: "Updated details", category: "Other", customCategory: "Town hall", startDate: shiftDate(today, 2), endDate: shiftDate(today, 3), startTime: "", endTime: "", allDay: true, status: "Draft", audience: "Other", customAudience: "Design", scheduledAt: null, createdBy: "protected-owner", createdAt: "protected-created", updatedAt: "protected-updated", publishedAt: "protected-published" });
  assert.equal(request.method, "PATCH");
  assert.equal(request.path, `/calendar/${id}`);
  assert.equal(Object.hasOwn(request.body, "id"), false);
  assert.doesNotThrow(() => eventInput(request.body));
  await updateCalendarEvent({ _id: "admin" }, String(id), request.body, deps);
  assert.deepEqual(savedIds, [String(id)]);
  assert.equal(stored.title, "After");
  assert.equal(stored.description, "Updated details");
  assert.equal(stored.category, "Other");
  assert.equal(stored.startDate, shiftDate(today, 2));
  assert.equal(stored.endDate, shiftDate(today, 3));
  assert.equal(stored.audience, "Other");
  assert.equal(stored.status, "Draft");
  assert.equal(stored.allDay, true);
  assert.equal(stored.createdBy, "original-creator");
  assert.equal(stored.createdAt, "original-created");
  await assert.rejects(updateCalendarEvent({ _id: "admin" }, String(id), { title: "No", createdBy: "attacker" }, deps), error => error.code === "INVALID_FIELD" && /createdBy/.test(error.message));
  await assert.rejects(updateCalendarEvent({ _id: "admin" }, String(id), { title: "No", unknownField: true }, deps), error => error.code === "INVALID_FIELD" && /unknownField/.test(error.message));
});

test("calendar update service supports title-only, date-only, category/audience, and description/all-day edits", async () => {
  const { default: mongoose } = await import("mongoose");
  const id = new mongoose.Types.ObjectId();
  const stored = {
    _id: id, title: "Before", description: "", category: "Company", customCategory: "",
    startDate: shiftDate(today, 2), endDate: shiftDate(today, 2), startTime: "10:00", endTime: "11:00",
    allDay: false, status: "Draft", audience: "All employees", customAudience: "", scheduledAt: null, publishedAt: null,
    createdBy: "creator", createdAt: "created", updatedAt: new Date(), async save() { this.updatedAt = new Date(); }
  };
  const deps = { EventModel: { findById: async value => String(value) === String(id) ? stored : null }, audit: async () => {}, notifyAdmin: async () => {}, notifyStaff: async () => {} };
  const cases = [
    [{ title: "Title only" }, () => assert.equal(stored.title, "Title only")],
    [{ startDate: shiftDate(today, 3), endDate: shiftDate(today, 4) }, () => { assert.equal(stored.startDate, shiftDate(today, 3)); assert.equal(stored.endDate, shiftDate(today, 4)); }],
    [{ category: "Meeting", audience: "Engineering" }, () => { assert.equal(stored.category, "Meeting"); assert.equal(stored.audience, "Engineering"); }],
    [{ description: "Details", allDay: true }, () => { assert.equal(stored.description, "Details"); assert.equal(stored.allDay, true); }]
  ];
  for (const [body, verify] of cases) {
    await updateCalendarEvent({ _id: "admin" }, String(id), body, deps);
    verify();
  }
  assert.equal(stored.createdBy, "creator");
  assert.equal(stored.createdAt, "created");
});

test("calendar publication notifications go only to eligible active staff with dedupe keys", async () => {
  const eligible = { _id: "staff-1", department: "Design", employeeId: "EMP-1" };
  const other = { _id: "staff-2", department: "Finance", employeeId: "EMP-2" };
  const sent = [];
  const deps = {
    UserModel: { find: filter => ({ select: () => ({ lean: async () => { assert.deepEqual(filter, { role: "staff", status: "active" }); return [eligible, other]; } }) }) },
    NotificationModel: { create: async notification => sent.push(notification) }
  };
  await notifyEligibleStaff({ _id: "event-1", title: "Design review", description: "Bring the quarterly plan.", category: "Company", startDate: "2027-01-12", endDate: "2027-01-13", audience: "Design", customAudience: "" }, "published", deps);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].employeeId, eligible._id);
  assert.equal(sent[0].kind, "calendar");
  assert.equal(sent[0].dedupeKey, "calendar:staff-1:event-1:published");
  assert.match(sent[0].body, /Category: Company/);
  assert.match(sent[0].body, /Date: 2027-01-12 – 2027-01-13/);
  assert.match(sent[0].body, /quarterly plan/);
  assert.equal(sent[0].actionUrl, "/calendar");
});

test("calendar audience matching includes all eligible Staff accounts and isolates specific audiences", async () => {
  const users = [
    { _id: "active-design", role: "staff", status: "active", department: "Design", employeeId: "EMP-1" },
    { _id: "active-finance", role: "staff", status: "active", department: "Finance", employeeId: "EMP-2" }
  ];
  const sent = [];
  const deps = {
    UserModel: { find: filter => ({ select: fields => ({ lean: async () => { assert.deepEqual(filter, { role: "staff", status: "active" }); assert.match(fields, /employeeId/); return users; } }) }) },
    NotificationModel: { create: async item => { sent.push(item); } }
  };
  const base = { _id: "event-2", title: "Event", description: "", category: "Holiday", startDate: "2027-01-12", endDate: "2027-01-12", customAudience: "" };
  await notifyEligibleStaff({ ...base, audience: "All employees" }, "published", deps);
  assert.deepEqual(sent.splice(0).map(item => item.employeeId).sort(), ["active-design", "active-finance"]);
  await notifyEligibleStaff({ ...base, audience: "Finance" }, "updated:1", deps);
  assert.deepEqual(sent.splice(0).map(item => item.employeeId), ["active-finance"]);
  await notifyEligibleStaff({ ...base, audience: "design" }, "updated:case", deps);
  assert.deepEqual(sent.splice(0).map(item => item.employeeId), ["active-design"]);
  await notifyEligibleStaff({ ...base, audience: "EMP-1" }, "updated:2", deps);
  assert.deepEqual(sent.splice(0).map(item => item.employeeId), ["active-design"]);
  await notifyEligibleStaff({ ...base, audience: "Other", customAudience: "Finance" }, "updated:3", deps);
  assert.deepEqual(sent.splice(0).map(item => item.employeeId), ["active-finance"]);
});

test("calendar update and cancellation notifications carry event details and dedupe retries", async () => {
  const users = [{ _id: "staff-user", department: "Design", employeeId: "EMP-1" }];
  const saved = new Map();
  const deps = {
    UserModel: { find: () => ({ select: () => ({ lean: async () => users }) }) },
    NotificationModel: { create: async item => { if (saved.has(item.dedupeKey)) { const error = new Error("duplicate"); error.code = 11000; throw error; } saved.set(item.dedupeKey, item); } }
  };
  const event = { _id: "event-3", title: "Founders Day", category: "Holiday", startDate: "2027-01-20", endDate: "2027-01-21", description: "Office closed", audience: "Design", customAudience: "" };
  await notifyEligibleStaff(event, "updated:revision-1", deps);
  await notifyEligibleStaff(event, "updated:revision-1", deps);
  await notifyEligibleStaff(event, "cancelled", deps);
  await notifyEligibleStaff(event, "cancelled", deps);
  assert.equal(saved.size, 2);
  const updateNotice = saved.get("calendar:staff-user:event-3:updated:revision-1");
  const cancellation = saved.get("calendar:staff-user:event-3:cancelled");
  assert.equal(updateNotice.title, "Calendar event updated");
  assert.match(updateNotice.body, /Founders Day has been updated/);
  assert.match(cancellation.body, /Founders Day has been cancelled/);
  assert.match(cancellation.body, /2027-01-20 – 2027-01-21/);
});

test("published event updates notify the new selected audience and cancellation notifies the previously published audience once", async () => {
  const { default: mongoose } = await import("mongoose");
  const id = new mongoose.Types.ObjectId();
  const stored = { _id: id, title: "Published event", description: "Details", category: "Company", customCategory: "", startDate: shiftDate(today, 2), endDate: shiftDate(today, 2), startTime: "10:00", endTime: "11:00", allDay: false, status: "Published", audience: "Design", customAudience: "", scheduledAt: null, publishedAt: new Date(), createdBy: "creator", updatedAt: new Date(), async save() { this.updatedAt = new Date(); } };
  const notifications = [];
  const deps = { EventModel: { findById: async () => stored }, audit: async () => {}, notifyAdmin: async () => {}, notifyStaff: async (event, revision) => notifications.push({ audience: event.audience, revision, title: event.title }) };
  await updateCalendarEvent({ _id: "admin" }, String(id), { audience: "Finance", title: "Updated event" }, deps);
  assert.equal(notifications[0].audience, "Finance");
  assert.match(notifications[0].revision, /^updated:/);
  assert.equal(notifications[0].title, "Updated event");
  await updateCalendarEvent({ _id: "admin" }, String(id), { status: "Cancelled" }, deps);
  assert.deepEqual(notifications[1], { audience: "Finance", revision: "cancelled", title: "Updated event" });
  assert.equal(stored.status, "Cancelled");
});

test("published event edits preserve publishedAt and reject client submitted protected fields", async () => {
  const { default: mongoose } = await import("mongoose");
  const id = new mongoose.Types.ObjectId();
  const publishedAt = new Date("2026-11-15T09:00:00.000Z");
  const stored = { _id: id, title: "Town hall", description: "Details", category: "Company", customCategory: "", startDate: shiftDate(today, 2), endDate: shiftDate(today, 2), startTime: "10:30", endTime: "19:00", allDay: false, status: "Published", audience: "Design", customAudience: "", scheduledAt: null, publishedAt, createdBy: "creator", createdAt: new Date("2026-11-01T00:00:00.000Z"), updatedAt: new Date(), async save() { this.updatedAt = new Date(); } };
  const deps = { EventModel: { findById: async () => stored }, audit: async () => {}, notifyAdmin: async () => {}, notifyStaff: async () => {} };

  const request = calendarEventRequest({ ...stored, id: String(id), title: "Town hall updated", startTime: "10:30", endTime: "19:00", audience: "Finance", description: "New details" });
  assert.equal(request.method, "PATCH");
  for (const key of ["publishedAt", "createdAt", "updatedAt", "createdBy", "_id", "id"]) assert.equal(Object.hasOwn(request.body, key), false);
  assert.equal(request.body.title, "Town hall updated");
  assert.equal(request.body.audience, "Finance");
  await updateCalendarEvent({ _id: "admin" }, String(id), request.body, deps);
  assert.equal(stored.title, "Town hall updated");
  assert.equal(stored.startDate, shiftDate(today, 2));
  assert.equal(stored.endDate, shiftDate(today, 2));
  assert.equal(stored.startTime, "10:30");
  assert.equal(stored.endTime, "19:00");
  assert.equal(stored.audience, "Finance");
  assert.equal(stored.description, "New details");
  assert.equal(stored.publishedAt, publishedAt);
  assert.equal(stored.createdBy, "creator");
  assert.throws(() => eventInput({ title: "Updated", publishedAt }), /Unknown or protected event fields were submitted: publishedAt/);
  await assert.rejects(updateCalendarEvent({ _id: "admin" }, String(id), { title: "Unauthorized timestamp", publishedAt: new Date() }, deps), error => error.code === "INVALID_FIELD" && /publishedAt/.test(error.message));
});

test("published event deletion sends an idempotent cancellation notice; drafts do not", async () => {
  const { default: mongoose } = await import("mongoose");
  const publishedId = new mongoose.Types.ObjectId();
  const draftId = new mongoose.Types.ObjectId();
  const makeEvent = (id, status) => ({ _id: id, title: "Event", endDate: shiftDate(today, 2), status, async deleteOne() { this.deleted = true; } });
  const events = new Map([[String(publishedId), makeEvent(publishedId, "Published")], [String(draftId), makeEvent(draftId, "Draft")]]);
  const sent = [];
  const deps = { EventModel: { findById: async id => events.get(String(id)) || null }, audit: async () => {}, notifyAdmin: async () => {}, notifyStaff: async (event, revision) => { sent.push({ id: String(event._id), revision }); } };
  await deleteCalendarEvent({ _id: "admin" }, String(publishedId), deps);
  await deleteCalendarEvent({ _id: "admin" }, String(draftId), deps);
  assert.deepEqual(sent, [{ id: String(publishedId), revision: "cancelled" }]);
});
