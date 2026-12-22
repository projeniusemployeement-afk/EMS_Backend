import test from "node:test";
import assert from "node:assert/strict";
import { submitLeave } from "../src/modules/leaves/leaves.service.js";

const staff = { _id: "64f000000000000000000001", role: "staff" };
const request = { type: "Permission", startDate: "2026-12-22", endDate: "2026-12-22", startTime: "9:30 AM", endTime: "11:00 AM", reason: "Personal appointment" };
const dto = async ([item]) => [{ id: String(item._id), employeeName: "Test Staff", ...item }];

test("Permission leave validates times, saves them, and sends the request through the existing review notification path", async () => {
  let saved;
  let notification;
  const result = await submitLeave(staff, request, {
    LeaveModel: { find: () => ({ lean: async () => [] }), create: async value => { saved = { _id: "64f000000000000000000003", ...value }; return saved; } },
    audit: async () => {}, dto,
    notify: async value => { notification = value; }
  });
  assert.equal(saved.type, "Permission");
  assert.equal(saved.startTime, "9:30 AM");
  assert.equal(saved.endTime, "11:00 AM");
  assert.equal(result.status, "Pending");
  assert.match(notification.body, /9:30 AM–11:00 AM/);
});

test("Permission leave rejects missing, invalid, reversed, and multi-date time ranges", async () => {
  const base = { LeaveModel: { find: () => ({ lean: async () => [] }), create: async () => assert.fail("invalid request must not save") }, audit: async () => {}, dto, notify: async () => {} };
  for (const invalid of [
    { ...request, startTime: "", endTime: "11:00 AM" },
    { ...request, startTime: "9:15", endTime: "11:00 AM" },
    { ...request, startTime: "1:00 PM", endTime: "12:30 PM" },
    { ...request, endDate: "2026-12-23" }
  ]) await assert.rejects(submitLeave(staff, invalid, base), error => error.status === 400);
});

test("same-day Permission requests may use separate time windows but cannot overlap", async () => {
  const existing = { type: "Permission", startDate: request.startDate, endDate: request.endDate, startTime: "9:00 AM", endTime: "10:00 AM", status: "Pending" };
  let created = false;
  const base = { LeaveModel: { find: () => ({ lean: async () => [existing] }), create: async value => { created = true; return { _id: "64f000000000000000000004", ...value }; } }, audit: async () => {}, dto, notify: async () => {} };
  await submitLeave(staff, { ...request, startTime: "10:00 AM", endTime: "11:00 AM" }, base);
  assert.equal(created, true);
  created = false;
  await assert.rejects(submitLeave(staff, { ...request, startTime: "9:30 AM", endTime: "10:30 AM" }, base), error => error.status === 409 && error.code === "LEAVE_OVERLAP");
  assert.equal(created, false);
});
