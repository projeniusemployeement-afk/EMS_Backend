import { monthlyPenalty } from "../../shared/utils/dateTime.js";

const presentStatuses = new Set(["Present", "Grace Time", "Delayed"]);

export function calculateEmployeeMonthlyTotals(rows, { configured, totalWorkingDays = null, joinedDate = "", today }) {
  const actualAttendance = rows.filter(row => row.attendanceId);
  const working = configured ? rows.filter(row => row.isWorkingDay) : [];
  const countedRows = configured ? working : actualAttendance;
  const presentDays = countedRows.filter(row => presentStatuses.has(row.status)).length;
  const delayedEntries = countedRows.filter(row => row.status === "Delayed").length;
  const halfDayRows = countedRows.filter(row => row.status === "Half-day");
  const approvedLeaveDays = configured ? working.filter(row => row.status === "Approved Leave").length : null;
  const absentDays = configured ? working.filter(row => row.status === "Absent").length : actualAttendance.filter(row => row.status === "Absent").length;
  const elapsed = configured ? working.filter(row => row.date <= today) : [];
  const elapsedLeaveDays = elapsed.filter(row => row.status === "Approved Leave").length;
  const eligibleWorkingDays = configured ? Math.max(0, elapsed.length - elapsedLeaveDays) : null;
  const attendanceCredit = presentDays + halfDayRows.length * 0.5;
  const percentage = eligibleWorkingDays > 0 ? Math.min(100, Math.round(attendanceCredit / eligibleWorkingDays * 100)) : null;
  return {
    totalWorkingDays: configured ? totalWorkingDays ?? working.filter(row => !joinedDate || row.date >= joinedDate).length : null,
    presentDays,
    approvedLeaveDays,
    absentDays,
    delayedEntries,
    lateEntryDeduction: monthlyPenalty(delayedEntries),
    permissionDays: null,
    halfDays: halfDayRows.length ? halfDayRows.length : null,
    attendanceCredit,
    eligibleWorkingDays,
    attendancePercentage: percentage,
    missingCheckouts: actualAttendance.filter(row => row.incompleteCheckout).length
  };
}

export function buildMonthlyDeductionDetails(rows) {
  const delayed = rows.filter(row => row.isWorkingDay && row.status === "Delayed").sort((a, b) => a.date.localeCompare(b.date));
  return delayed.flatMap((row, index) => index % 2 === 1 ? [{
    date: row.date,
    checkIn: row.checkIn,
    reason: "Two delayed check-ins in the selected month",
    deductedDays: 0.5,
    calculationBasis: `Delayed check-in ${index + 1} of ${delayed.length}; every second delayed check-in adds a 0.5 day deduction`,
    policy: "0.5 day for each pair of delayed check-ins per employee per calendar month"
  }] : []);
}
