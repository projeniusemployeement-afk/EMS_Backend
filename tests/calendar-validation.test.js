import test from "node:test";
import assert from "node:assert/strict";
import { eventInput, notifyEligibleStaff, updateCalendarEvent } from "../src/modules/calendar/calendar.service.js";
import { localDateTimeParts } from "../src/shared/utils/dateTime.js";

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

test("calendar updates reject invalid IDs and persist edits to the selected event", async () => {
  const { default: mongoose } = await import("mongoose");
  const id = new mongoose.Types.ObjectId();
  const stored = {
    _id: id, title: "Before", description: "", category: "Company", customCategory: "",
    startDate: shiftDate(today, 1), endDate: shiftDate(today, 1), startTime: "10:00", endTime: "11:00",
    allDay: false, status: "Draft", audience: "All employees", customAudience: "", scheduledAt: null,
    publishedAt: null, updatedAt: new Date(), async save() { this.updatedAt = new Date(); }
  };
  const savedIds = [];
  const deps = {
    EventModel: { findById: async eventId => { savedIds.push(String(eventId)); return String(eventId) === String(id) ? stored : null; } },
    audit: async () => {}, notifyAdmin: async () => {}, notifyStaff: async () => {}
  };
  await assert.rejects(updateCalendarEvent({ _id: "admin" }, "not-an-id", { title: "Changed" }, deps), error => error.code === "INVALID_ID");
  await updateCalendarEvent({ _id: "admin" }, String(id), { title: "After" }, deps);
  assert.deepEqual(savedIds, [String(id)]);
  assert.equal(stored.title, "After");
});

test("calendar publication notifications go only to eligible active staff with dedupe keys", async () => {
  const eligible = { _id: "staff-1", department: "Design", employeeId: "EMP-1" };
  const other = { _id: "staff-2", department: "Finance", employeeId: "EMP-2" };
  const sent = [];
  const deps = {
    UserModel: { find: filter => ({ select: () => ({ lean: async () => { assert.deepEqual(filter, { role: "staff", status: "active" }); return [eligible, other]; } }) }) },
    NotificationModel: { create: async notification => sent.push(notification) }
  };
  await notifyEligibleStaff({ _id: "event-1", title: "Design review", audience: "Design", customAudience: "" }, "published", deps);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].employeeId, eligible._id);
  assert.equal(sent[0].kind, "calendar");
  assert.equal(sent[0].dedupeKey, "calendar:staff-1:event-1:published");
});
