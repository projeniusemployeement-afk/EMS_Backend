import test from "node:test";
import assert from "node:assert/strict";
import { buildMonthlyDeductionDetails, calculateEmployeeMonthlyTotals } from "../src/modules/attendance/monthlyAttendanceCalculations.js";

const rows = [
  { date: "2026-11-02", status: "Present", isWorkingDay: true, attendanceId: "1" },
  { date: "2026-11-03", status: "Grace Time", isWorkingDay: true, attendanceId: "2" },
  { date: "2026-11-04", status: "Delayed", isWorkingDay: true, checkIn: "10:40", attendanceId: "3" },
  { date: "2026-11-05", status: "Approved Leave", isWorkingDay: true },
  { date: "2026-11-06", status: "Absent", isWorkingDay: true },
  { date: "2026-11-07", status: "Holiday", isWorkingDay: false },
  { date: "2026-11-08", status: "Weekend", isWorkingDay: false }
];

test("monthly totals include grace and delayed in Present once and count only approved leave rows", () => {
  const totals = calculateEmployeeMonthlyTotals(rows, { configured: true, totalWorkingDays: 5, today: "2026-11-06" });
  assert.equal(totals.presentDays, 3);
  assert.equal(totals.delayedEntries, 1);
  assert.equal(totals.approvedLeaveDays, 1);
  assert.equal(totals.absentDays, 1);
  assert.equal(totals.attendancePercentage, 75);
});

test("half-days contribute one half credit, deductions are separate, and unknown policies remain unavailable", () => {
  const tracked = [...rows, { date: "2026-11-09", status: "Half-day", isWorkingDay: true }];
  const totals = calculateEmployeeMonthlyTotals(tracked, { configured: true, totalWorkingDays: 6, today: "2026-11-09" });
  assert.equal(totals.halfDays, 1);
  assert.equal(totals.attendanceCredit, 3.5);
  assert.equal(totals.permissionDays, null);
  assert.equal(totals.lateEntryDeduction, 0);
});

test("attendance percentage safely handles a zero eligible working-day denominator and caps at 100", () => {
  assert.equal(calculateEmployeeMonthlyTotals([{ date: "2026-11-01", status: "Approved Leave", isWorkingDay: true }], { configured: true, totalWorkingDays: 1, today: "2026-11-01" }).attendancePercentage, null);
  const high = calculateEmployeeMonthlyTotals([{ date: "2026-11-01", status: "Present", isWorkingDay: true }, { date: "2026-11-02", status: "Present", isWorkingDay: true }], { configured: true, totalWorkingDays: 1, today: "2026-11-02" });
  assert.equal(high.attendancePercentage, 100);
});

test("monthly deduction details add one 0.5-day entry per pair of unique delayed dates", () => {
  const delayed = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"].map((date, index) => ({ date, checkIn: `10:4${index}`, status: "Delayed", isWorkingDay: true }));
  delayed.push({ date: "2026-11-06", status: "Delayed", isWorkingDay: false, checkIn: "11:00" });
  const details = buildMonthlyDeductionDetails(delayed);
  assert.deepEqual(details.map(item => [item.date, item.deductedDays]), [["2026-11-03", 0.5], ["2026-11-05", 0.5]]);
});
