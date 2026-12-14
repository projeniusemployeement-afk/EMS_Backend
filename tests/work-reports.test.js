import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { pagePermission } from "../src/shared/utils/validators.js";
import { validateAccountBody } from "../src/modules/users/users.validation.js";
import { validateDailyUpdate, validateWorkSuggestion } from "../src/modules/work-reports/workReports.validation.js";
import DailyWorkReport from "../src/modules/work-reports/workReports.model.js";
import Employee from "../src/modules/employees/employees.model.js";
import AuditLog from "../src/modules/audit-logs/auditLogs.model.js";
import { getAdminWorkReports, markWorkSuggestionRead, sendWorkSuggestion, submitEveningUpdate, submitMorningUpdate, workReportSubmissionWindow } from "../src/modules/work-reports/workReports.service.js";
import { localDateTimeParts } from "../src/shared/utils/dateTime.js";

test("daily update messages are trimmed and required", () => {
  assert.deepEqual(validateDailyUpdate({ message: "  Work on portal improvements  " }), { message: "Work on portal improvements" });
  assert.throws(() => validateDailyUpdate({ message: "   " }), error => error.code === "MESSAGE_REQUIRED");
  assert.throws(() => validateDailyUpdate({ message: "x".repeat(5001) }), error => error.code === "MESSAGE_TOO_LONG");
  assert.throws(() => validateDailyUpdate({ message: "Update", employeeId: "another-user" }), error => error.code === "INVALID_FIELD");
  assert.throws(() => validateDailyUpdate({ message: 42 }), error => error.code === "INVALID_MESSAGE");
});

test("legacy morning and evening duplicate guards are recognized by the strict report schema", () => {
  const base = { employeeId: new mongoose.Types.ObjectId(), workDate: "2026-11-30" };
  const filters = [
    { ...base, morningSubmittedAt: null, morningUpdate: { $in: ["", null] }, mainObjective: { $in: ["", null] }, planSubmittedAt: null },
    { ...base, eveningSubmittedAt: null, eveningUpdate: { $in: ["", null] }, "report.workCompleted": { $in: ["", null] }, "report.submissions.0": { $exists: false }, submittedAt: null }
  ];

  for (const filter of filters) {
    const query = DailyWorkReport.findOneAndUpdate(filter, { $set: { morningUpdate: "Test" } }, { upsert: true });
    assert.doesNotThrow(() => query.cast(DailyWorkReport));
  }
  assert.throws(() => new DailyWorkReport({ unknownField: "still rejected" }), error => error.name === "StrictModeError");
});

test("work suggestions are trimmed, required, bounded, and reject client-supplied identity", () => {
  assert.deepEqual(validateWorkSuggestion({ message: "  Prioritize the registration flow.  " }), { message: "Prioritize the registration flow." });
  assert.throws(() => validateWorkSuggestion({ message: " " }), error => error.code === "MESSAGE_REQUIRED");
  assert.throws(() => validateWorkSuggestion({ message: "x".repeat(5001) }), error => error.code === "MESSAGE_TOO_LONG");
  assert.throws(() => validateWorkSuggestion({ message: "Do this", employeeId: "another-user" }), error => error.code === "INVALID_FIELD");
});

test("work report access uses its existing Admin page permission", () => {
  assert.equal(pagePermission({ role: "admin", permissions: { "work-reports": true } }, "work-reports"), true);
  assert.equal(pagePermission({ role: "admin", permissions: { "work-reports": false } }, "work-reports"), false);
  assert.equal(pagePermission({ role: "super_admin", permissions: {} }, "work-reports"), true);
  assert.equal(validateAccountBody({ name: "Work Admin", role: "admin", department: "Engineering", designation: "Administrator", phone: "9876543210", password: "StrongPass123!", permissions: { "work-reports": true } }).permissions["work-reports"], true);
});

test("daily submission windows honor configured IST boundaries and disabled settings", () => {
  const at = value => new Date(`2026-11-30T${value}+05:30`);
  const settings = { morningUpdateEnabled: true, morningUpdateStartTime: "10:00", morningUpdateEndTime: "12:00", eveningUpdateEnabled: true, eveningUpdateStartTime: "15:00", eveningUpdateEndTime: "20:00" };
  assert.equal(workReportSubmissionWindow("morning", at("09:59:59"), settings).code, "MORNING_WINDOW_NOT_OPEN");
  assert.equal(workReportSubmissionWindow("morning", at("10:00:00"), settings).canSubmit, true);
  assert.equal(workReportSubmissionWindow("morning", at("12:00:59"), settings).canSubmit, true);
  assert.equal(workReportSubmissionWindow("morning", at("12:01:00"), settings).code, "MORNING_WINDOW_CLOSED");
  assert.equal(workReportSubmissionWindow("evening", at("14:59:59"), settings).code, "EVENING_WINDOW_NOT_OPEN");
  assert.equal(workReportSubmissionWindow("evening", at("15:00:00"), settings).canSubmit, true);
  assert.equal(workReportSubmissionWindow("evening", at("20:00:59"), settings).canSubmit, true);
  assert.equal(workReportSubmissionWindow("evening", at("20:01:00"), settings).code, "EVENING_WINDOW_CLOSED");
  assert.equal(workReportSubmissionWindow("morning", at("10:30:00")).code, "MORNING_UPDATE_DISABLED");
});

test("server rejects an out-of-window Staff submission before writing a report", async () => {
  let writes = 0;
  const dependencies = {
    now: new Date("2026-11-30T03:30:00Z"),
    SettingsUserModel: { findOne: () => ({ select() { return this; }, lean: async () => ({ preferences: { morningUpdateEnabled: true, morningUpdateStartTime: "10:00", morningUpdateEndTime: "12:00" } }) }) },
    EmployeeModel: { findOne: () => ({ select() { return this; }, lean: async () => ({ employeeId: "EMP-1", name: "Staff" }) }) },
    ReportModel: { findOneAndUpdate: () => { writes += 1; throw new Error("Must not write outside the window"); } }
  };
  await assert.rejects(submitMorningUpdate({ _id: new mongoose.Types.ObjectId() }, { message: "Early submission" }, "Asia/Kolkata", dependencies), error => error.code === "MORNING_WINDOW_NOT_OPEN");
  assert.equal(writes, 0);
});

test("past work suggestion dates are rejected before any report write", async () => {
  const today = localDateTimeParts(new Date(), "Asia/Kolkata").date;
  const past = new Date(`${today}T12:00:00Z`);
  past.setUTCDate(past.getUTCDate() - 1);
  const pastDate = past.toISOString().slice(0, 10);
  const staffId = new mongoose.Types.ObjectId();
  await assert.rejects(sendWorkSuggestion({ _id: new mongoose.Types.ObjectId(), name: "Admin" }, staffId.toString(), pastDate, { message: "Past suggestion" }, {
    UserModel: { findOne: () => { throw new Error("Must reject before lookup"); } }
  }), error => error.code === "PAST_SUGGESTION_DATE");
});

test("morning and evening updates update the same daily record independently", async () => {
  const originalEmployeeFindOne = Employee.findOne;
  const originalFindOneAndUpdate = DailyWorkReport.findOneAndUpdate;
  const originalAuditCreate = AuditLog.create;
  const id = new mongoose.Types.ObjectId();
  const user = { _id: id };
  const employee = { employeeId: "stf-100", name: "Test Staff", department: "Operations" };
  const records = new Map();
  let updateCalls = 0;

  Employee.findOne = () => ({ select() { return this; }, lean: async () => employee });
  DailyWorkReport.findOneAndUpdate = (filter, update) => ({
    lean: async () => {
      updateCalls += 1;
      const key = `${filter.employeeId}:${filter.workDate}`;
      const record = records.get(key) || { _id: new mongoose.Types.ObjectId(), employeeId: filter.employeeId, workDate: filter.workDate };
      Object.assign(record, update.$set);
      records.set(key, record);
      return record;
    }
  });
  AuditLog.create = async () => { throw new Error("Audit storage unavailable"); };

  try {
    const settingsUser = { findOne: () => ({ select() { return this; }, lean: async () => ({ preferences: { morningUpdateEnabled: true, morningUpdateStartTime: "10:00", morningUpdateEndTime: "12:00", eveningUpdateEnabled: true, eveningUpdateStartTime: "15:00", eveningUpdateEndTime: "20:00" } }) }) };
    const morning = await submitMorningUpdate(user, { message: "Plan the portal fixes" }, "Asia/Kolkata", { SettingsUserModel: settingsUser, now: new Date("2026-11-30T04:30:00Z") });
    const evening = await submitEveningUpdate(user, { message: "Finished the portal fixes" }, "Asia/Kolkata", { SettingsUserModel: settingsUser, now: new Date("2026-11-30T11:30:00Z") });
    assert.equal(records.size, 1);
    assert.equal(updateCalls, 2);
    assert.equal(morning.morningUpdate, "Plan the portal fixes");
    assert.equal(evening.morningUpdate, "Plan the portal fixes");
    assert.equal(evening.eveningUpdate, "Finished the portal fixes");
    assert.ok(evening.morningSubmittedAt);
    assert.ok(evening.eveningSubmittedAt);
    assert.equal(evening.employeeId, employee.employeeId);
  } finally {
    Employee.findOne = originalEmployeeFindOne;
    DailyWorkReport.findOneAndUpdate = originalFindOneAndUpdate;
    AuditLog.create = originalAuditCreate;
  }
});

test("a second morning submission cannot overwrite the first report value", async () => {
  const user = { _id: new mongoose.Types.ObjectId() };
  const employee = { employeeId: "EMP-77", name: "Window Test", department: "Operations" };
  let stored = null;
  const dependencies = {
    now: new Date("2026-11-30T04:00:00Z"),
    SettingsUserModel: { findOne: () => ({ select() { return this; }, lean: async () => ({ preferences: { morningUpdateEnabled: true, morningUpdateStartTime: "09:00", morningUpdateEndTime: "10:00" } }) }) },
    EmployeeModel: { findOne: () => ({ select() { return this; }, lean: async () => employee }) },
    ReportModel: { findOneAndUpdate: (filter, update) => ({ lean: async () => {
      assert.equal(filter.morningSubmittedAt, null);
      assert.deepEqual(filter.morningUpdate, { $in: ["", null] });
      if (stored?.morningSubmittedAt) { const error = new Error("duplicate"); error.code = 11000; throw error; }
      stored = { _id: new mongoose.Types.ObjectId(), employeeId: user._id, workDate: filter.workDate, ...(stored || {}), ...update.$set, suggestions: [] };
      return stored;
    } }) },
    audit: async () => {}
  };
  const first = await submitMorningUpdate(user, { message: "Original submission" }, "Asia/Kolkata", dependencies);
  assert.equal(first.morningUpdate, "Original submission");
  await assert.rejects(submitMorningUpdate(user, { message: "Replacement attempt" }, "Asia/Kolkata", dependencies), error => error.code === "DAILY_UPDATE_ALREADY_SUBMITTED");
  assert.equal(stored.morningUpdate, "Original submission");
});

test("a legacy morning submission remains protected from a new morning update", async () => {
  const user = { _id: new mongoose.Types.ObjectId() };
  const employee = { employeeId: "EMP-78", name: "Legacy Test", department: "Operations" };
  let submittedFilter;
  const dependencies = {
    now: new Date("2026-11-30T04:00:00Z"),
    SettingsUserModel: { findOne: () => ({ select() { return this; }, lean: async () => ({ preferences: { morningUpdateEnabled: true, morningUpdateStartTime: "09:00", morningUpdateEndTime: "10:00" } }) }) },
    EmployeeModel: { findOne: () => ({ select() { return this; }, lean: async () => employee }) },
    ReportModel: { findOneAndUpdate: (filter) => ({ lean: async () => {
      submittedFilter = filter;
      const duplicate = new Error("The unique staff/date record already exists");
      duplicate.code = 11000;
      throw duplicate;
    } }) },
    audit: async () => {}
  };

  await assert.rejects(submitMorningUpdate(user, { message: "Replacement attempt" }, "Asia/Kolkata", dependencies), error => error.code === "DAILY_UPDATE_ALREADY_SUBMITTED");
  assert.deepEqual(submittedFilter.mainObjective, { $in: ["", null] });
  assert.equal(submittedFilter.planSubmittedAt, null);
});

test("admin suggestions append to the selected staff date and notify the verified staff account", async () => {
  const workDate = localDateTimeParts(new Date(), "Asia/Kolkata").date;
  const staffId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();
  const reportId = new mongoose.Types.ObjectId();
  const admin = { _id: adminId, name: "Admin One" };
  const report = { _id: reportId, employeeId: staffId, workDate, morningUpdate: "Finish employee registration", suggestions: [{ message: "Previous guidance" }] };
  let filter, update, notification, auditArgs;
  const dependencies = {
    UserModel: { findOne: criteria => ({ select() { assert.deepEqual(criteria, { _id: staffId.toString(), role: "staff", status: "active" }); return this; }, lean: async () => ({ _id: staffId, name: "Staff One" }) }) },
    ReportModel: {
      findOneAndUpdate: (criteria, changes) => ({ lean: async () => { filter = criteria; update = changes; return report; } })
    },
    NotificationModel: { create: async value => { notification = value; } },
    audit: async (...args) => { auditArgs = args; }
  };
  const result = await sendWorkSuggestion(admin, staffId.toString(), workDate, { message: "Prioritize API integration tests." }, dependencies);
  assert.deepEqual(filter, { employeeId: staffId, workDate });
  assert.equal(update.$setOnInsert.employeeId, staffId);
  assert.equal(update.$push.suggestions.message, "Prioritize API integration tests.");
  assert.equal(update.$push.suggestions.adminId, adminId);
  assert.equal(result.adminName, "Admin One");
  assert.equal(result.notified, true);
  assert.equal(notification.employeeId, staffId);
  assert.equal(notification.kind, "work_suggestion");
  assert.equal(notification.workDate, workDate);
  assert.equal(auditArgs[0], adminId);
});

test("Admin work report range returns stored dates and filters by selected employee", async () => {
  const userIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const employees = userIds.map((userId, index) => ({ userId, employeeId: `EMP-${index + 1}`, name: `Staff ${index + 1}`, department: "Operations", status: "Active" }));
  const reports = [
    { _id: new mongoose.Types.ObjectId(), employeeId: userIds[0], workDate: "2026-11-02", morningUpdate: "Plan A", morningSubmittedAt: new Date("2026-11-02T04:30:00.000Z"), eveningUpdate: "Done A", eveningSubmittedAt: new Date("2026-11-02T12:30:00.000Z"), suggestions: [] },
    { _id: new mongoose.Types.ObjectId(), employeeId: userIds[1], workDate: "2026-11-03", morningUpdate: "Plan B", morningSubmittedAt: new Date("2026-11-03T04:35:00.000Z"), suggestions: [] }
  ];
  const UserModel = { find: filter => ({ select() { return this; }, lean: async () => filter.status === "active" ? userIds.map(_id => ({ _id })) : userIds.map((_id, index) => ({ _id, status: "active" })) }), findOne: () => ({ select() { return this; }, lean: async () => ({ preferences: { morningUpdateEnabled: true, morningUpdateEndTime: "10:00", eveningUpdateEnabled: true, eveningUpdateEndTime: "18:00" } }) }) };
  const ReportModel = { find: filter => ({ sort() { return this; }, lean: async () => reports.filter(item => item.workDate >= filter.workDate.$gte && item.workDate <= filter.workDate.$lte) }) };
  const EmployeeModel = { find: () => ({ select() { return this; }, lean: async () => employees }) };
  const all = await getAdminWorkReports({ from: "2026-11-01", to: "2026-11-30", page: "1", limit: "100" }, "Asia/Kolkata", { UserModel, ReportModel, EmployeeModel });
  assert.equal(all.data.length, 2);
  assert.equal(all.data[0].workDate, "2026-11-03");
  assert.equal(all.data[1].morningUpdate, "Plan A");
  const one = await getAdminWorkReports({ from: "2026-11-01", to: "2026-11-30", employeeId: String(userIds[0]), page: "1", limit: "100" }, "Asia/Kolkata", { UserModel, ReportModel, EmployeeModel });
  assert.equal(one.data.length, 1);
  assert.equal(one.data[0].employeeId, "EMP-1");
  assert.equal(all.employees.length, 2);
  assert.deepEqual(all.departments, ["Operations"]);
  assert.equal(all.data.find(row => row.employeeId === "EMP-1").morningSubmissionStatus, "Submitted");
  assert.equal(all.data.find(row => row.employeeId === "EMP-2").morningSubmissionStatus, "Late Submitted");
  const inDepartment = await getAdminWorkReports({ from: "2026-11-01", to: "2026-11-30", department: "Operations" }, "Asia/Kolkata", { UserModel, ReportModel, EmployeeModel });
  assert.equal(inDepartment.data.length, 2);
  const otherDepartment = await getAdminWorkReports({ from: "2026-11-01", to: "2026-11-30", department: "Sales" }, "Asia/Kolkata", { UserModel, ReportModel, EmployeeModel });
  assert.equal(otherDepartment.employees.length, 0);
  const departmentSearch = await getAdminWorkReports({ from: "2026-11-01", to: "2026-11-30", department: "Operations", search: "staff 2" }, "Asia/Kolkata", { UserModel, ReportModel, EmployeeModel });
  assert.deepEqual(departmentSearch.employees.map(employee => employee.employeeId), ["EMP-2"]);
});

test("staff can mark only a suggestion in their own report as read", async () => {
  const staffId = new mongoose.Types.ObjectId();
  const suggestionId = new mongoose.Types.ObjectId();
  let criteria;
  await assert.rejects(markWorkSuggestionRead({ _id: staffId }, suggestionId.toString(), {
    ReportModel: { findOneAndUpdate: (filter, update) => { criteria = filter; assert.ok(update.$set["suggestions.$.readAt"] instanceof Date); return { lean: async () => null }; } }
  }), error => error.code === "SUGGESTION_NOT_FOUND");
  assert.deepEqual(criteria, { employeeId: staffId, "suggestions._id": suggestionId.toString() });
});
