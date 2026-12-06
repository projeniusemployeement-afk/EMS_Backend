import test from "node:test";
import assert from "node:assert/strict";
import { getMonthlyAttendance } from "../src/modules/attendance/monthlyAttendance.service.js";
import { processAbsences } from "../src/modules/attendance/attendance.controller.js";
import { localDateTimeParts } from "../src/shared/utils/dateTime.js";

const chain = value => ({ select() { return this; }, lean: async () => value });
const correctionRequests = { find: () => chain([]) };
const januaryWorkingDates = Array.from({ length: 31 }, (_, index) => `2020-01-${String(index + 1).padStart(2, "0")}`).filter(date => ![0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay()) && date !== "2020-01-01");

test("monthly attendance is scoped to the authenticated staff member and calculates delay deductions", async () => {
  const staffId = "staff-mongo-id";
  const employee = { userId: staffId, employeeId: "EMP-1", name: "Staff One", department: "Ops", status: "Active", joinedDate: "2020-01-01" };
  const models = {
    CorrectionRequestModel: { find: () => chain(["Pending", "Approved", "Rejected"].map(status => ({ _id: status, employeeId: staffId, workDate: "2020-01-06", status, requestedValues: { checkIn: "10:00" }, reason: "Correction" }))) },
    UserModel: { findOne: () => chain({ preferences: { weeklyOffDays: [0, 6] } }) },
    WorkingDaysModel: { findOne: () => chain({ workingDates: [...januaryWorkingDates, "2020-01-01"], totalWorkingDays: januaryWorkingDates.length + 1 }) },
    EmployeeModel: { findOne: () => chain(employee) },
    AttendanceModel: { find: () => ({ lean: async () => [
      { _id: "attendance-a", employeeId: staffId, workDate: "2020-01-06", status: "Delayed", checkInTime: "10:40:00", checkOutTime: "", checkInAt: new Date("2020-01-06T05:10:00Z"), checkOutAt: null },
      { _id: "attendance-b", employeeId: staffId, workDate: "2020-01-07", status: "Delayed", checkInTime: "10:41:00", checkOutTime: "18:00:00", checkInAt: new Date("2020-01-07T05:11:00Z"), checkOutAt: new Date("2020-01-07T12:30:00Z") }
    ] }) },
    LeaveModel: { find: () => chain([{ employeeId: staffId, startDate: "2020-01-08", endDate: "2020-01-08", status: "Approved" }]) },
    CalendarModel: { find: () => chain([{ title: "New Year", startDate: "2020-01-01", endDate: "2020-01-01" }]) }
  };
  const result = await getMonthlyAttendance({ _id: staffId, role: "staff" }, { month: "2020-01", employeeId: "someone-else" }, "Asia/Kolkata", models);
  assert.equal(result.summary.employeeId, "EMP-1");
  assert.equal(result.summary.delayedEntries, 2);
  assert.equal(result.summary.lateEntryDeduction, 0.5);
  assert.equal(result.summary.approvedLeaveDays, 1);
  assert.equal(result.summary.absentDays, 19);
  assert.equal(result.summary.missingCheckouts, 1);
  assert.deepEqual(result.summary.correctionCounts, { Pending: 1, Approved: 1, Rejected: 1 });
  assert.equal(result.companyWorkingDays, 22);
  assert.equal(result.records.find(row => row.date === "2020-01-01").status, "Holiday");
  assert.equal(result.records.find(row => row.date === "2020-01-08").status, "Approved Leave");
});

test("monthly attendance rejects malformed month input and admins without attendance permission", async () => {
  await assert.rejects(getMonthlyAttendance({ _id: "x", role: "staff" }, { month: "2026-13" }, "Asia/Kolkata"), error => error.code === "INVALID_MONTH");
  await assert.rejects(getMonthlyAttendance({ _id: "x", role: "admin", permissions: {} }, { month: "2026-12" }, "Asia/Kolkata"), error => error.code === "FORBIDDEN");
});

test("company working days are unique calendar dates, not employee-day totals", async () => {
  const people = [{ _id: "u1" }, { _id: "u2" }];
  const profiles = people.map((person, index) => ({ userId: person._id, employeeId: `EMP-${index + 1}`, name: `Staff ${index + 1}`, department: index ? "Sales" : "Ops", status: "Active", joinedDate: "2020-01-01" }));
  const models = {
    CorrectionRequestModel: correctionRequests,
    UserModel: { find: () => chain(people), findOne: () => chain({ preferences: { weeklyOffDays: [0, 6] } }) },
    WorkingDaysModel: { findOne: () => chain({ workingDates: januaryWorkingDates, totalWorkingDays: januaryWorkingDates.length }) },
    EmployeeModel: { findOne: filter => chain(profiles.find(profile => filter.employeeId?.test?.(profile.employeeId)) || null), find: () => chain(profiles) },
    AttendanceModel: { find: () => ({ lean: async () => [] }) },
    LeaveModel: { find: () => chain([]) },
    CalendarModel: { find: () => chain([{ title: "New Year", startDate: "2020-01-01", endDate: "2020-01-01" }]) }
  };
  const result = await getMonthlyAttendance({ _id: "admin", role: "super_admin" }, { month: "2020-01" }, "Asia/Kolkata", models);
  assert.equal(result.companyWorkingDays, 22);
  assert.equal(result.summaries.length, 2);
  assert.equal(result.summaries.reduce((sum, item) => sum + item.totalWorkingDays, 0), 44);
  const department = await getMonthlyAttendance({ _id: "admin", role: "super_admin" }, { month: "2020-01", department: "Ops" }, "Asia/Kolkata", models);
  assert.equal(department.summaries.length, 1);
  assert.equal(department.companyWorkingDays, 22);
  const individual = await getMonthlyAttendance({ _id: "admin", role: "super_admin" }, { month: "2020-01", employeeId: "EMP-2" }, "Asia/Kolkata", models);
  assert.equal(individual.summaries.length, 1);
  assert.equal(individual.summary.employeeId, "EMP-2");
  assert.equal(individual.companyWorkingDays, 22);
});

test("monthly attendance never infers workdays or absence when a month is unconfigured", async () => {
  const staffId = "staff-unconfigured";
  const models = {
    CorrectionRequestModel: correctionRequests,
    EmployeeModel: { findOne: () => chain({ userId: staffId, employeeId: "EMP-U", name: "Staff U", department: "Ops", status: "Active" }) },
    AttendanceModel: { find: () => ({ lean: async () => [] }) },
    LeaveModel: { find: () => chain([]) },
    CalendarModel: { find: () => chain([]) },
    WorkingDaysModel: { findOne: () => chain(null) }
  };
  const result = await getMonthlyAttendance({ _id: staffId, role: "staff" }, { month: "2020-01" }, "Asia/Kolkata", models);
  assert.equal(result.configured, false);
  assert.equal(result.companyWorkingDays, null);
  assert.equal(result.summary.totalWorkingDays, null);
  assert.equal(result.summary.attendancePercentage, null);
  assert.equal(result.summary.absentDays, 0);
});

test("scheduled absence processing skips dates until explicitly configured as working", async () => {
  const unconfigured = await processAbsences("Asia/Kolkata", new Date("2020-01-06T05:00:00Z"), {
    UserModel: { findOne: () => chain({ preferences: { absenceCutoffTime: "10:30" } }) },
    WorkingDaysModel: { findOne: () => chain(null) },
    CalendarModel: { findOne: () => chain(null) }
  });
  assert.equal(unconfigured.reason, "working_days_not_configured");
  const nonWorking = await processAbsences("Asia/Kolkata", new Date("2020-01-06T05:00:00Z"), {
    UserModel: { findOne: () => chain({ preferences: { absenceCutoffTime: "10:30" } }) },
    WorkingDaysModel: { findOne: () => chain({ workingDates: ["2020-01-07"] }) },
    CalendarModel: { findOne: () => chain(null) }
  });
  assert.equal(nonWorking.reason, "non_working_date");
  const holiday = await processAbsences("Asia/Kolkata", new Date("2020-01-06T05:00:00Z"), {
    UserModel: { findOne: () => chain({ preferences: { absenceCutoffTime: "10:30" } }) },
    WorkingDaysModel: { findOne: () => chain({ workingDates: ["2020-01-06"] }) },
    CalendarModel: { findOne: () => chain({ title: "Company Holiday" }) }
  });
  assert.equal(holiday.reason, "holiday");
});

test("scheduled absences use cutoff, approved leave precedence, immutable user IDs, and remain idempotent", async () => {
  const staffId = "507f1f77bcf86cd799439011";
  const creates = [];
  const updates = [];
  const attendanceRows = new Map();
  const models = {
    WorkingDaysModel: { findOne: () => chain({ workingDates: ["2020-01-06"] }) },
    CalendarModel: { findOne: () => chain(null) },
    UserModel: {
      findOne: () => chain({ preferences: { absenceCutoffTime: "10:30" } }),
      find: () => chain([{ _id: staffId }])
    },
    EmployeeModel: { distinct: async () => [staffId] },
    LeaveModel: { distinct: async () => [] },
    AttendanceModel: {
      findOne: ({ employeeId }) => chain(attendanceRows.get(String(employeeId)) || null),
      create: async record => { creates.push(record); attendanceRows.set(String(record.employeeId), { ...record, _id: `attendance-${creates.length}` }); },
      updateOne: async (...args) => { updates.push(args); const row = attendanceRows.get(staffId); if (row) row.status = args[1].$set.status; return { matchedCount: 1 }; }
    }
  };
  const beforeCutoff = await processAbsences("Asia/Kolkata", new Date("2020-01-06T04:59:00Z"), models);
  assert.equal(beforeCutoff.reason, "before_cutoff");
  const afterCutoff = new Date("2020-01-06T05:00:00Z");
  assert.equal((await processAbsences("Asia/Kolkata", afterCutoff, models)).processed, 1);
  assert.equal(creates[0].employeeId, staffId);
  assert.equal(creates[0].workDate, "2020-01-06");
  assert.equal(creates[0].status, "Absent");
  assert.equal("location" in creates[0], false);
  assert.equal("photoStorageKey" in creates[0], false);
  assert.equal((await processAbsences("Asia/Kolkata", afterCutoff, models)).processed, 0);

  models.LeaveModel.distinct = async () => [staffId];
  assert.equal((await processAbsences("Asia/Kolkata", afterCutoff, models)).processed, 1);
  assert.equal(updates[0][1].$set.status, "Leave");
  assert.equal(attendanceRows.get(staffId).status, "Leave");

  const pendingLeaveModel = { distinct: async () => [] };
  models.LeaveModel = pendingLeaveModel;
  attendanceRows.clear();
  assert.equal((await processAbsences("Asia/Kolkata", afterCutoff, models)).processed, 1);
  assert.equal(creates.at(-1).status, "Absent");
});

test("absence finalization uses an Admin deadline extension saved during the scheduled pass", async () => {
  const staffId = "507f1f77bcf86cd799439012";
  let settingsReads = 0;
  const created = [];
  const result = await processAbsences("Asia/Kolkata", new Date("2020-01-06T07:00:00Z"), {
    UserModel: {
      findOne: () => chain({ preferences: { absenceCutoffTime: settingsReads++ === 0 ? "12:00" : "14:00" } }),
      find: () => chain([{ _id: staffId }])
    },
    WorkingDaysModel: { findOne: () => chain({ workingDates: ["2020-01-06"] }) },
    CalendarModel: { findOne: () => chain(null) },
    EmployeeModel: { distinct: async () => [staffId] },
    LeaveModel: { distinct: async () => [] },
    AttendanceModel: {
      findOne: () => chain(null),
      create: async row => { created.push(row); }
    }
  });
  assert.equal(settingsReads, 2);
  assert.equal(result.processed, 0);
  assert.equal(created.length, 0);
});

test("a current-day cutoff absence is cleared when the latest deadline is extended, without touching prior dates", async () => {
  const timezone = "Asia/Kolkata";
  const today = localDateTimeParts(new Date(), timezone).date;
  const priorDate = localDateTimeParts(new Date(Date.now() - 86400000), timezone).date;
  const deletionQueries = [];
  const makeModels = date => {
    let reads = 0;
    return {
      UserModel: {
        findOne: () => chain({ preferences: { absenceCutoffTime: reads++ === 0 ? "12:00" : "22:30" } }),
        find: () => chain([])
      },
      WorkingDaysModel: { findOne: () => chain({ workingDates: [date] }) },
      CalendarModel: { findOne: () => chain(null) },
      EmployeeModel: { distinct: async () => [] },
      LeaveModel: { distinct: async () => [] },
      AttendanceModel: { deleteMany: async query => { deletionQueries.push(query); return { deletedCount: 1 }; } }
    };
  };
  const atFivePm = date => new Date(`${date}T11:30:00.000Z`);
  await processAbsences(timezone, atFivePm(today), makeModels(today));
  assert.deepEqual(deletionQueries, [{ workDate: today, status: "Absent", absenceReason: "cutoff", checkInAt: null, checkOutAt: null }]);
  await processAbsences(timezone, atFivePm(priorDate), makeModels(priorDate));
  assert.equal(deletionQueries.length, 1, "historical cutoff absences are left unchanged");
});

test("absence processing fails closed and clears only current-day generated absences when no deadline is configured", async () => {
  const timezone = "Asia/Kolkata";
  const today = localDateTimeParts(new Date(), timezone).date;
  const deleted = [];
  const result = await processAbsences(timezone, new Date(`${today}T11:30:00.000Z`), {
    UserModel: { findOne: () => chain({ preferences: {} }) },
    AttendanceModel: { deleteMany: async query => { deleted.push(query); return { deletedCount: 1 }; } }
  });
  assert.equal(result.reason, "deadline_not_configured");
  assert.deepEqual(deleted, [{ workDate: today, status: "Absent", absenceReason: "cutoff", checkInAt: null, checkOutAt: null }]);
});
