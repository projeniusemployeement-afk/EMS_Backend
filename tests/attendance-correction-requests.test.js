import test from "node:test";
import assert from "node:assert/strict";
import { reviewAttendanceCorrectionRequest, submitAttendanceCorrectionRequest } from "../src/modules/attendance/attendanceCorrectionRequests.service.js";

test("Staff correction requests require a reason and prevent duplicate pending requests", async () => {
  const user = { _id: "staff-1", name: "Staff One" };
  let requestInput;
  const models = {
    AttendanceModel: { findOne: () => ({ select() { return this; }, lean: async () => ({ _id: "attendance-1" }) }) },
    RequestModel: { create: async value => { requestInput = value; return value; } }
  };
  await assert.rejects(submitAttendanceCorrectionRequest(user, { date: "2026-12-01", requestedValues: { checkIn: "09:00" } }, models), error => error.code === "INVALID_FIELD");
  await submitAttendanceCorrectionRequest(user, { date: "2026-12-01", requestedValues: { checkIn: "09:00" }, reason: "I forgot to check in" }, models);
  assert.equal(requestInput.attendanceId, "attendance-1");
  models.RequestModel.create = async () => { throw Object.assign(new Error("duplicate"), { code: 11000 }); };
  await assert.rejects(submitAttendanceCorrectionRequest(user, { date: "2026-12-01", requestedValues: { checkOut: "17:00" }, reason: "Forgot" }, models), error => error.code === "PENDING_CORRECTION_EXISTS");
});

test("Attendance correction rejection requires a reason and records the reviewer", async () => {
  const item = { _id: "0123456789abcdef01234567", employeeId: "staff-1", workDate: "2026-12-01", requestedValues: { checkIn: "09:00" }, reason: "Missed check-in", status: "Pending", async save() {} };
  const notifications = [];
  const audits = [];
  const models = {
    RequestModel: { findOneAndUpdate: async (_filter, update) => { Object.assign(item, update.$set); return item; } },
    NotificationModel: { create: async value => notifications.push(value) },
    audit: async (...args) => audits.push(args)
  };
  const admin = { _id: "admin-1", name: "Admin One" };
  await assert.rejects(reviewAttendanceCorrectionRequest({ requestId: item._id, admin, status: "Rejected", timeZone: "Asia/Kolkata", models }), error => error.code === "REJECTION_REASON_REQUIRED");
  const result = await reviewAttendanceCorrectionRequest({ requestId: item._id, admin, status: "Rejected", reason: "No supporting evidence", timeZone: "Asia/Kolkata", models });
  assert.equal(result.status, "Rejected");
  assert.equal(result.reviewerName, admin.name);
  assert.equal(result.reviewReason, "No supporting evidence");
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].employeeId, item.employeeId);
  assert.equal(audits.length, 1);
});
