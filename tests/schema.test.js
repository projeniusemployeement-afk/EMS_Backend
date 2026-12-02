import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import User from "../src/modules/users/users.model.js";
import Employee from "../src/modules/employees/employees.model.js";
import Attendance from "../src/modules/attendance/attendance.model.js";
import LeaveRequest from "../src/modules/leaves/leaves.model.js";
import CalendarEvent from "../src/modules/calendar/calendar.model.js";
import Notification from "../src/modules/notifications/notifications.model.js";
import AuditLog from "../src/modules/audit-logs/auditLogs.model.js";
import DailyWorkReport from "../src/modules/work-reports/workReports.model.js";
import MonthlyWorkingDays from "../src/modules/attendance/monthlyWorkingDays.model.js";

test("Mongo models declare stable explicit collection names", () => {
  assert.deepEqual([
    User.collection.collectionName, Employee.collection.collectionName, Attendance.collection.collectionName,
    LeaveRequest.collection.collectionName, CalendarEvent.collection.collectionName,
    Notification.collection.collectionName, DailyWorkReport.collection.collectionName, AuditLog.collection.collectionName, MonthlyWorkingDays.collection.collectionName
  ], ["users", "employees", "attendance_records", "leave_requests", "calendar_events", "notifications", "daily_work_reports", "audit_logs", "monthly_working_days"]);
});

test("monthly working-day configuration has one record per year and month", () => {
  assert.ok(MonthlyWorkingDays.schema.indexes().some(([keys, options]) => keys.year === 1 && keys.month === 1 && options.unique === true));
});

test("attendance schema requires one employee record per work date", () => {
  assert.ok(Attendance.schema.indexes().some(([keys, options]) => keys.employeeId === 1 && keys.workDate === 1 && options.unique === true));
});

test("user schema keeps generated account IDs and work emails unique and profile photo storage private", () => {
  assert.ok(User.schema.indexes().some(([keys, options]) => keys.employeeId === 1 && options.unique === true && options.sparse === true));
  assert.ok(User.schema.indexes().some(([keys, options]) => keys.email === 1 && options.unique === true && options.partialFilterExpression?.email?.$gt === ""));
  assert.equal(User.schema.path("profilePhotoStorageKey").options.select, undefined);
  for (const key of ["morningUpdateEnabled", "morningUpdateStartTime", "morningUpdateEndTime", "eveningUpdateEnabled", "eveningUpdateStartTime", "eveningUpdateEndTime"]) assert.ok(User.schema.path(`preferences.${key}`), `Missing shared setting ${key}`);
});

test("legacy attendance records without a photo remain valid", () => {
  const record = new Attendance({
    employeeId: new User()._id,
    workDate: "2026-10-28",
    checkInAt: new Date("2026-10-28T03:30:00.000Z"),
    checkInTime: "09:00:00",
    status: "Present",
    location: { latitude: 13, longitude: 80, accuracyMeters: 20, capturedAt: new Date("2026-10-28T03:29:00.000Z") }
  });
  assert.equal(record.validateSync(), undefined);
});

test("automatic absent and leave records need no GPS or photo while check-ins still require GPS", () => {
  const base = { employeeId: new User()._id, workDate: "2026-10-28", checkInAt: null, checkInTime: "", status: "Absent" };
  assert.equal(new Attendance(base).validateSync(), undefined);
  assert.equal(new Attendance({ ...base, status: "Leave" }).validateSync(), undefined);
  const invalidCheckin = new Attendance({ ...base, status: "Present", checkInAt: new Date(), checkInTime: "09:00:00" });
  assert.ok(invalidCheckin.validateSync().errors.location);
  const incompleteLocation = new Attendance({ ...base, status: "Present", location: { latitude: 13, longitude: 80 } });
  assert.deepEqual(Object.keys(incompleteLocation.validateSync().errors).sort(), ["location.accuracyMeters", "location.capturedAt"].sort());
});

test("leave schema preserves cancelled status and cancellation audit metadata", () => {
  const record = new LeaveRequest({
    employeeId: new User()._id,
    type: "Annual leave",
    startDate: "2026-11-02",
    endDate: "2026-11-02",
    days: 1,
    reason: "Personal",
    status: "Cancelled",
    cancelledBy: new User()._id,
    cancelledAt: new Date("2026-11-01T12:00:00Z")
  });
  assert.equal(record.validateSync(), undefined);
});

test("daily work updates enforce one staff record per work date and append admin suggestions", () => {
  assert.ok(DailyWorkReport.schema.indexes().some(([keys, options]) => keys.employeeId === 1 && keys.workDate === 1 && options.unique === true));
  const valid = new DailyWorkReport({ employeeId: new User()._id, workDate: "2026-11-02", morningUpdate: "Plan", morningSubmittedAt: new Date() });
  assert.equal(valid.validateSync(), undefined);
  assert.ok(DailyWorkReport.schema.path("eveningUpdate"));
  assert.ok(DailyWorkReport.schema.path("eveningSubmittedAt"));
  assert.ok(DailyWorkReport.schema.path("suggestions"));
  valid.suggestions.push({ adminId: new User()._id, adminName: "Admin", message: "Focus on testing" });
  assert.equal(valid.validateSync(), undefined);
  assert.equal(DailyWorkReport.schema.path("tasks"), undefined);
  const invalidTimestamp = DailyWorkReport.findOneAndUpdate({}, { $set: { morningUpdateSubmittedAt: new Date() } });
  assert.throws(() => invalidTimestamp._castUpdate(invalidTimestamp.getUpdate()), mongoose.Error.StrictModeError);
});
