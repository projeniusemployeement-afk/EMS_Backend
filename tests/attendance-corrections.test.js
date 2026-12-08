import test from "node:test";
import assert from "node:assert/strict";
import { applyAttendanceCorrection } from "../src/modules/attendance/attendanceCorrections.service.js";

const existing = () => ({
  _id: "0123456789abcdef01234567", employeeId: "staff-id", workDate: "2026-12-05", checkInTime: "10:40:00", checkInAt: new Date("2026-12-05T05:10:00Z"),
  checkOutTime: "", checkOutAt: null, status: "Delayed", source: "employee_gps", location: { latitude: 12, longitude: 77, accuracyMeters: 20, capturedAt: new Date("2026-12-05T05:10:00Z"), address: "Bengaluru" },
  set(values) { Object.assign(this, values); }, async save() { if (this.conflict) throw Object.assign(new Error("duplicate"), { code: 11000 }); return this; }
});
const modelsFor = record => ({
  AttendanceModel: { findById: async () => record, exists: async () => null },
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

test("address corrections persist without replacing captured GPS coordinates", async () => {
  const record = existing();
  const result = await applyAttendanceCorrection({ attendanceId: record._id, input: { address: "Updated Bengaluru address", reason: "Corrected location text" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) });
  assert.equal(result.record.location.address, "Updated Bengaluru address");
  assert.equal(result.record.location.latitude, 12);
  assert.equal(result.record.location.longitude, 77);
  assert.equal(result.audit.previousValues.address, "Bengaluru");
  assert.equal(result.audit.updatedValues.address, "Updated Bengaluru address");
});

test("address and manual check-in can be recorded when no GPS location was captured", async () => {
  const record = { ...existing(), workDate: "2026-12-05", checkInTime: "", checkInAt: null, checkOutTime: "", checkOutAt: null, status: "Absent", source: "", location: null };
  const result = await applyAttendanceCorrection({ attendanceId: record._id, input: { checkIn: "09:15", address: "Office, Bengaluru", reason: "Network connectivity issue" }, admin, timeZone: "Asia/Kolkata", action: "manual_created", models: modelsFor(record) });
  assert.equal(result.record.status, "Present");
  assert.equal(result.record.source, "admin_manual");
  assert.equal(result.record.manualAddress, "Office, Bengaluru");
  assert.equal(result.record.location, null);
  assert.equal(result.audit.reason, "Network connectivity issue");
  assert.equal(result.audit.action, "manual_created");
  assert.equal(result.audit.adminId, admin._id);
  assert.ok(result.audit.modifiedAt instanceof Date);
  assert.ok(result.audit.modifiedAt);
});

test("supported status edits persist and are included in the administrator audit", async () => {
  const record = existing();
  const result = await applyAttendanceCorrection({ attendanceId: record._id, input: { status: "Permission", checkIn: "", checkOut: "", reason: "Approved permission" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) });
  assert.equal(result.record.status, "Permission");
  assert.equal(result.record.checkInTime, "");
  assert.ok(result.audit.changedFields.includes("status"));
  assert.equal(result.audit.updatedValues.status, "Permission");
});

test("attendance status edits reject unsupported values and time/status mismatches", async () => {
  const record = existing();
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { status: "Holiday", reason: "Fix" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "INVALID_STATUS");
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { status: "Present", checkIn: "11:00", reason: "Fix" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "STATUS_TIME_MISMATCH");
});

test("attendance correction rejects invalid times and duplicate employee dates", async () => {
  const record = existing();
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { checkIn: "18:00", checkOut: "17:00", reason: "Fix" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "CHECK_OUT_BEFORE_CHECK_IN");
  record.conflict = true;
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { date: "2026-12-04", reason: "Move" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "ATTENDANCE_DATE_CONFLICT");
});

test("date correction excludes its own record and updates the existing identity using a date-only key", async () => {
  const record = existing();
  const queries = [];
  const models = modelsFor(record);
  models.AttendanceModel.exists = async query => { queries.push(query); return null; };
  const result = await applyAttendanceCorrection({ attendanceId: record._id, input: { date: "2026-12-06", checkIn: "10:40", reason: "Corrected date" }, admin, timeZone: "Asia/Kolkata", models });
  assert.equal(result.record._id, "0123456789abcdef01234567");
  assert.equal(result.record.workDate, "2026-12-06");
  assert.equal(result.record.checkInAt.toISOString(), "2026-12-06T05:10:00.000Z");
  assert.equal(result.audit.attendanceId, record._id);
  assert.deepEqual(queries, [{ employeeId: "staff-id", workDate: "2026-12-06", _id: { $ne: record._id } }]);
});

test("keeping the original date does not query duplicates and another employee is outside the duplicate scope", async () => {
  const record = existing();
  const models = modelsFor(record);
  let queries = 0;
  models.AttendanceModel.exists = async () => { queries += 1; return null; };
  const result = await applyAttendanceCorrection({ attendanceId: record._id, input: { checkIn: "10:40", reason: "Corrected note" }, admin, timeZone: "Asia/Kolkata", models });
  assert.equal(result.record.workDate, "2026-12-05");
  assert.equal(queries, 0);
  models.AttendanceModel.exists = async query => { assert.equal(query.employeeId, record.employeeId); return null; };
  await applyAttendanceCorrection({ attendanceId: record._id, input: { date: "2026-12-06", checkIn: "10:40", reason: "Corrected date" }, admin, timeZone: "Asia/Kolkata", models });
});

test("date correction rejects a real duplicate for the same employee", async () => {
  const record = existing();
  const models = modelsFor(record);
  models.AttendanceModel.exists = async () => ({ _id: "another-record" });
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { date: "2026-12-06", checkIn: "10:40", reason: "Corrected date" }, admin, timeZone: "Asia/Kolkata", models }), error => error.code === "ATTENDANCE_DATE_CONFLICT");
  assert.equal(record.workDate, "2026-12-05");
});

test("date correction rejects impossible calendar dates", async () => {
  const record = existing();
  await assert.rejects(applyAttendanceCorrection({ attendanceId: record._id, input: { date: "2026-02-30", checkIn: "10:40", reason: "Corrected date" }, admin, timeZone: "Asia/Kolkata", models: modelsFor(record) }), error => error.code === "INVALID_DATE");
});
