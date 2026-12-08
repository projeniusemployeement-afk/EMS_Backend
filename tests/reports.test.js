import test from "node:test";
import assert from "node:assert/strict";
import { buildAttendanceReport } from "../src/modules/reports/reports.service.js";
import { validateReportQuery } from "../src/modules/reports/reports.validation.js";

function queryResult(value) {
  return { select() { return this; }, sort() { return this; }, lean: async () => value };
}

const employeeRows = [
  { userId: "u1", employeeId: "E1", name: "A One", department: "Engineering", status: "Active" },
  { userId: "u2", employeeId: "E2", name: "B Two", department: "Engineering", status: "Active" },
];
const sourceRows = [
  ["u1", "Present", "09:00:00", "17:00:00"], ["u1", "Grace Time", "10:32:00", "18:00:00"],
  ["u1", "Delayed", "10:50:00", "18:00:00"], ["u2", "Delayed", "11:00:00", ""],
  ["u2", "Absent", "", ""], ["u2", "Leave", "", ""], ["u2", "Permission", "", ""], ["u2", "Half-day", "09:00:00", "13:00:00"],
].map(([employeeId, status, checkInTime, checkOutTime], index) => ({
  _id: `a${index}`, employeeId, status, workDate: "2026-11-02", checkInTime, checkOutTime,
  checkInAt: checkInTime ? new Date(`2026-11-02T${checkInTime}Z`) : null,
  checkOutAt: checkOutTime ? new Date(`2026-11-02T${checkOutTime}Z`) : null,
}));

function models(rows = sourceRows) {
  const calls = { attendance: [], employees: [] };
  return {
    calls,
    AttendanceModel: { find(filter) { calls.attendance.push(filter); return queryResult(rows); } },
    EmployeeModel: { find(filter) { calls.employees.push(filter); return queryResult(filter.userId ? employeeRows.filter(item => filter.userId.$in.includes(item.userId)) : employeeRows); } },
    UserModel: { find() { return queryResult([]); } },
  };
}

test("report counts delayed as attended, keeps absent and leave buckets separate", async () => {
  const fake = models();
  const report = await buildAttendanceReport({}, { from: "2026-11-01", to: "2026-11-30" }, fake);
  assert.deepEqual({ present: report.summary.present, grace: report.summary.grace, delayed: report.summary.delayed, absent: report.summary.absent, attended: report.summary.attended, approvedLeave: report.summary.approvedLeave, permissionDays: report.summary.permissionDays, halfDays: report.summary.halfDays }, { present: 1, grace: 1, delayed: 2, absent: 1, attended: 5, approvedLeave: 1, permissionDays: 1, halfDays: 1 });
  assert.equal(report.records.filter(row => row.incompleteCheckout).length, 1);
  assert.equal(report.summary.incompleteCheckout, 1);
  assert.equal(report.summary.attendanceCredit, 4.5);
  assert.equal(report.departments.find(row => row.department === "Engineering").averageWorkingHours, 6.66);
});

test("employee and department filters map employee number to its linked user", async () => {
  const fake = models(sourceRows.slice(0, 3));
  await buildAttendanceReport({ employeeId: "e1", department: "Engineering" }, { from: "2026-11-01", to: "2026-11-30" }, fake);
  assert.deepEqual(fake.calls.attendance[0].employeeId, "u1");
  assert.deepEqual(fake.calls.employees[0], { status: { $ne: "Inactive" }, department: "Engineering" });
});

test("invalid date range and unsafe filters are validated", () => {
  assert.throws(() => validateReportQuery({ from: "2026-11-30", to: "2026-11-01" }));
  assert.equal(validateReportQuery({ from: "2026-11-01", to: "2026-11-30", department: " Engineering ", employeeId: "E-1" }).department, "Engineering");
});
