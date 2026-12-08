import test from "node:test";
import assert from "node:assert/strict";
import { applyAttendanceCorrection } from "../src/modules/attendance/attendanceCorrections.service.js";

const existing = () => ({
  _id: "0123456789abcdef01234567", employeeId: "staff-id", workDate: "2026-12-05", checkInTime: "10:40:00", checkInAt: new Date("2026-12-05T05:10:00Z"),
  checkOutTime: "", checkOutAt: null, status: "Delayed", source: "employee_gps", location: { latitude: 12, longitude: 77, accuracyMeters: 20, capturedAt: new Date("2026-12-05T05:10:00Z"), address: "Bengaluru" },
  set(values) { Object.assign(this, values); }, async save() { if (this.conflict) throw Object.assign(new Error("duplicate"), { code: 11000 }); return this; }
});
const modelsFor = record => ({
  AttendanceModel: { findById: async () => record },
  EmployeeModel: { findOne: () => ({ select() { return this; }, lean: async () => ({ employeeId: "EMP042", name: "José Employee" }) }) },
  AuditModel: { create: async value => ({ _id: "audit-1", ...value }) }
});
const admin = { _id: "admin-id", name: "Admin Person", role: "super_admin" };

test("attendance correction requires a reason and at least one editable field", async () => {
  const record = existing();
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { checkIn: "09:00" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "REQUIRED_FIELD");
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { reason: "Fix" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "EMPTY_CORRECTION");
});

test("manual correction recalculates timestamps and preserves Employee GPS source with an immutable audit snapshot", async () => {
  const record = existing();
  let auditInput;
  const models = modelsFor(record);
  models.AuditModel.create = async input => { auditInput = input; return { _id: "audit-1", ...input }; };
  const result = await applyAttendanceCorrection({ attendanceId: record._id, input: { checkIn: "09:00", checkOut: "17:30", reason: "Approved timesheet correction" }, admin, timeZone: "Asia/Kolkata", models });
  assert.equal(result.record.checkInTime, "09:00:00");
  assert.equal(result.record.checkOutTime, "17:30:00");
  assert.equal(result.record.status, "Present");
  assert.equal(result.record.source, "employee_gps");
  assert.equal(auditInput.employeeId, "EMP042");
  assert.equal(auditInput.adminName, admin.name);
  assert.equal(auditInput.employeeName, "José Employee");
  assert.equal(auditInput.adminRole, "super_admin");
  assert.equal(auditInput.workDate, "2026-12-05");
  assert.deepEqual(auditInput.changedFields.sort(), ["checkIn", "checkInAt", "checkOut", "checkOutAt", "status"].sort());
  assert.equal(auditInput.previousValues.checkIn, "10:40:00");
  assert.equal(auditInput.updatedValues.checkOut, "17:30:00");
  assert.equal(auditInput.reason, "Approved timesheet correction");
});

test("attendance correction rejects invalid times and duplicate employee dates", async () => {
  const record = existing();
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { checkIn: "18:00", checkOut: "17:00", reason: "Fix" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "CHECK_OUT_BEFORE_CHECK_IN");
  record.conflict = true;
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { date: "2026-12-04", reason: "Move" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "ATTENDANCE_DATE_CONFLICT");
});
