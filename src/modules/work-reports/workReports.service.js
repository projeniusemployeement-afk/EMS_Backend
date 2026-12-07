import DailyWorkReport from "./workReports.model.js";
import User from "../users/users.model.js";
import Employee from "../employees/employees.model.js";
import Notification from "../notifications/notifications.model.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { localDateTimeParts, isDateKey } from "../../shared/utils/dateTime.js";
import { pagination } from "../../shared/utils/pagination.js";
import { validateDailyUpdate, validateWorkSuggestion } from "./workReports.validation.js";
import mongoose from "mongoose";

const workReportWindowKeys = ["morningUpdateEnabled", "morningUpdateStartTime", "morningUpdateEndTime", "eveningUpdateEnabled", "eveningUpdateStartTime", "eveningUpdateEndTime"];
const defaultWorkReportWindows = { morningUpdateEnabled: false, morningUpdateStartTime: "", morningUpdateEndTime: "", eveningUpdateEnabled: false, eveningUpdateStartTime: "", eveningUpdateEndTime: "" };

function currentWorkDate(now = new Date()) {
  return localDateTimeParts(now, "Asia/Kolkata").date;
}

function assertToday(workDate, now = new Date()) {
  const today = currentWorkDate(now);
  if (workDate !== today) throw new HttpError(400, "WORK_DATE_MUST_BE_TODAY", `Daily updates can only be edited for the current organization work date (${today}).`);
}

export function workReportSubmissionWindow(type, now = new Date(), configuration = defaultWorkReportWindows) {
  const seconds = localDateTimeParts(now, "Asia/Kolkata").seconds;
  const prefix = type === "morning" ? "morningUpdate" : type === "evening" ? "eveningUpdate" : null;
  if (!prefix) throw new TypeError("Work report update type must be morning or evening.");
  const settings = { ...defaultWorkReportWindows, ...configuration };
  if (!settings[`${prefix}Enabled`]) return { canSubmit: false, code: `${type.toUpperCase()}_UPDATE_DISABLED` };
  const start = settings[`${prefix}StartTime`], end = settings[`${prefix}EndTime`];
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start || "") || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end || "") || start >= end) return { canSubmit: false, code: "WORK_REPORT_WINDOW_UNCONFIGURED" };
  const toSeconds = time => { const [hour, minute] = time.split(":").map(Number); return hour * 3600 + minute * 60; };
  const startSeconds = toSeconds(start), endSeconds = toSeconds(end) + 59;
  if (seconds < startSeconds) return { canSubmit: false, code: `${type.toUpperCase()}_WINDOW_NOT_OPEN`, startTime: start, endTime: end };
  if (seconds > endSeconds) return { canSubmit: false, code: `${type.toUpperCase()}_WINDOW_CLOSED`, startTime: start, endTime: end };
  return { canSubmit: true, code: "OPEN", startTime: start, endTime: end };
}

function legacyEveningSubmission(report = {}) {
  const submissions = report.submissions || [];
  return submissions.at(-1)?.submittedAt || report.submittedAt || null;
}

function updateDto(record, employee = {}) {
  const legacyReport = record.report || {};
  return {
    id: String(record._id),
    employeeId: employee.employeeId || "",
    employeeName: employee.name || "",
    department: employee.department || "",
    workDate: record.workDate,
    morningUpdate: record.morningUpdate || record.mainObjective || "",
    morningSubmittedAt: record.morningSubmittedAt || (record.mainObjective ? record.planSubmittedAt || record.createdAt || null : null),
    eveningUpdate: record.eveningUpdate || legacyReport.workCompleted || legacyReport.submissions?.at(-1)?.workCompleted || "",
    eveningSubmittedAt: record.eveningSubmittedAt || (legacyReport.workCompleted || legacyReport.submissions?.length ? legacyEveningSubmission(legacyReport) : null),
    createdAt: record.createdAt || null,
    updatedAt: record.updatedAt || null,
    suggestions: (record.suggestions || []).map(suggestion => ({ id: String(suggestion._id), adminId: String(suggestion.adminId), adminName: suggestion.adminName, message: suggestion.message, workDate: record.workDate, createdAt: suggestion.createdAt, readAt: suggestion.readAt || null }))
  };
}

function userId(user) {
  return user?._id;
}

async function getEmployee(user, EmployeeModel = Employee) {
  const employee = await EmployeeModel.findOne({ userId: userId(user), status: { $ne: "Inactive" } }).select("employeeId name department").lean();
  if (!employee) throw new HttpError(403, "EMPLOYEE_PROFILE_REQUIRED", "An active employee profile is required to submit daily updates.");
  return employee;
}

async function upsertOwnUpdate(user, field, value, dependencies = {}) {
  const EmployeeModel = dependencies.EmployeeModel || Employee;
  const ReportModel = dependencies.ReportModel || DailyWorkReport;
  const Audit = dependencies.audit || writeAudit;
  const now = dependencies.now || new Date();
  const employee = await getEmployee(user, EmployeeModel);
  const workDate = currentWorkDate(now);
  assertToday(workDate, now);
  const type = field === "morningUpdate" ? "morning" : "evening";
  const SettingsUserModel = dependencies.SettingsUserModel || User;
  const settingsOwner = await SettingsUserModel.findOne({ role: "super_admin" }).select(workReportWindowKeys.map(key => `preferences.${key}`).join(" ")).lean();
  const window = workReportSubmissionWindow(type, now, settingsOwner?.preferences);
  if (!window.canSubmit) {
    const label = type === "morning" ? "Morning" : "Evening";
    const formatTime = time => { if (!time) return "an administrator-configured time"; const [hour, minute] = time.split(":").map(Number); return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(2020, 0, 1, hour, minute))); };
    const message = window.code.endsWith("_DISABLED") ? `${label} submissions are disabled by your administrator.` : window.code === "WORK_REPORT_WINDOW_UNCONFIGURED" ? `${label} submission timing has not been configured.` : window.code.endsWith("_NOT_OPEN") ? `${label} submission opens at ${formatTime(window.startTime)} IST.` : `${label} submission window has closed at ${formatTime(window.endTime)} IST.`;
    throw new HttpError(400, window.code, message);
  }
  const submittedAt = now;
  const timestampField = field === "morningUpdate" ? "morningSubmittedAt" : "eveningSubmittedAt";
  const submissionFilter = { employeeId: userId(user), workDate, [timestampField]: null, [field]: { $in: ["", null] } };
  if (field === "morningUpdate") Object.assign(submissionFilter, { mainObjective: { $in: ["", null] }, planSubmittedAt: null });
  else Object.assign(submissionFilter, { "report.workCompleted": { $in: ["", null] }, "report.submissions.0": { $exists: false }, submittedAt: null });
  let record;
  try {
    record = await ReportModel.findOneAndUpdate(
      submissionFilter,
      { $set: { [field]: value, [timestampField]: submittedAt }, $setOnInsert: { employeeId: userId(user), workDate } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, "DAILY_UPDATE_ALREADY_SUBMITTED", `Your ${type} update has already been submitted for today.`);
    throw error;
  }
  if (!record) throw new HttpError(409, "DAILY_UPDATE_ALREADY_SUBMITTED", `Your ${type} update has already been submitted for today.`);
  try {
    await Audit(userId(user), `daily_work_report.${field}_submitted`, "DailyWorkReport", record._id, { workDate, submittedAt });
  } catch (error) {
    console.error("Daily update was saved but its audit log could not be written", { name: error?.name, code: error?.code });
  }
  return updateDto(record, employee);
}

export async function getTodayWorkReport(user, timeZone) {
  const workDate = currentWorkDate();
  const employee = await getEmployee(user);
  const record = await DailyWorkReport.findOne({ employeeId: userId(user), workDate }).lean();
  return { workDate, update: record ? updateDto(record, employee) : null };
}

export async function submitMorningUpdate(user, body, timeZone, dependencies = {}) {
  const { message } = validateDailyUpdate(body);
  return upsertOwnUpdate(user, "morningUpdate", message, dependencies);
}

export async function submitEveningUpdate(user, body, timeZone, dependencies = {}) {
  const { message } = validateDailyUpdate(body);
  return upsertOwnUpdate(user, "eveningUpdate", message, dependencies);
}

export async function getMyWorkReports(user, query = {}) {
  const { page, limit, skip } = pagination(query);
  const filter = { employeeId: userId(user) };
  const [records, total, employee] = await Promise.all([
    DailyWorkReport.find(filter).sort({ workDate: -1 }).skip(skip).limit(limit).lean(),
    DailyWorkReport.countDocuments(filter),
    getEmployee(user)
  ]);
  return { data: records.map(record => updateDto(record, employee)), pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

export async function getAdminWorkReports(query, timeZone, { UserModel = User, ReportModel = DailyWorkReport, EmployeeModel = Employee } = {}) {
  const workDate = query.date || "";
  const from = query.from || workDate || currentWorkDate();
  const to = query.to || workDate || from;
  if (!isDateKey(from) || !isDateKey(to) || from > to) throw new HttpError(400, "INVALID_WORK_DATE", "Choose a valid work date range in YYYY-MM-DD format.");
  const { page, limit, skip } = pagination(query);
  const [users, reports, settingsOwner] = await Promise.all([
    UserModel.find({ role: "staff", status: "active" }).select("_id").lean(),
    ReportModel.find({ workDate: { $gte: from, $lte: to } }).sort({ workDate: -1 }).lean(),
    UserModel.findOne({ role: "super_admin", status: "active" }).select("preferences.morningUpdateEnabled preferences.morningUpdateEndTime preferences.eveningUpdateEnabled preferences.eveningUpdateEndTime").lean()
  ]);
  const staffIds = [...new Set([...users.map(user => String(user._id)), ...reports.map(report => String(report.employeeId))])];
  const staffUsers = staffIds.length ? await UserModel.find({ _id: { $in: staffIds }, role: "staff" }).select("_id status").lean() : [];
  const staffUserIds = staffUsers.map(user => user._id);
  const employees = staffUserIds.length ? await EmployeeModel.find({ userId: { $in: staffUserIds } }).select("userId employeeId name department status").lean() : [];
  const activeIds = new Set(users.map(user => String(user._id)));
  const existingIds = new Set(reports.map(report => String(report.employeeId)));
  const eligibleEmployees = employees.filter(employee => existingIds.has(String(employee.userId)) || activeIds.has(String(employee.userId)) && employee.status !== "Inactive");
  const search = String(query.search || "").trim().toLowerCase();
  const employeeFilter = String(query.employeeId || "").trim().toLowerCase();
  const departmentFilter = String(query.department || "").trim().toLowerCase();
  const departments = [...new Set(eligibleEmployees.map(employee => String(employee.department || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const matched = eligibleEmployees.filter(employee => (!departmentFilter || String(employee.department || "").trim().toLowerCase() === departmentFilter) && (!search || `${employee.name} ${employee.employeeId} ${employee.department}`.toLowerCase().includes(search)) && (!employeeFilter || String(employee.userId).toLowerCase() === employeeFilter || String(employee.employeeId || "").toLowerCase() === employeeFilter));
  const daily = from === to;
  const preferences = settingsOwner?.preferences || {};
  const submissionStatus = (timestamp, date, enabled, endTime) => {
    if (!timestamp) return "Not Submitted";
    if (!enabled || !/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime || "")) return "Submitted";
    const closesAt = new Date(`${date}T${endTime}:59+05:30`).valueOf();
    return new Date(timestamp).valueOf() > closesAt ? "Late Submitted" : "Submitted";
  };
  const withStatuses = row => ({
    ...row,
    morningSubmissionStatus: submissionStatus(row.morningSubmittedAt, row.workDate, preferences.morningUpdateEnabled, preferences.morningUpdateEndTime),
    eveningSubmissionStatus: submissionStatus(row.eveningSubmittedAt, row.workDate, preferences.eveningUpdateEnabled, preferences.eveningUpdateEndTime)
  });
  const storedRows = reports.filter(report => matched.some(employee => String(employee.userId) === String(report.employeeId))).map(report => {
    const employee = matched.find(item => String(item.userId) === String(report.employeeId));
    return withStatuses({ ...updateDto(report, employee), staffUserId: String(employee.userId) });
  });
  const rowsToReturn = daily ? [...storedRows, ...matched.filter(employee => !reports.some(report => String(report.employeeId) === String(employee.userId))).map(employee => withStatuses({ id: `missing-${employee.userId}-${from}`, staffUserId: String(employee.userId), employeeId: employee.employeeId, employeeName: employee.name, department: employee.department || "", workDate: from, morningUpdate: "", morningSubmittedAt: null, eveningUpdate: "", eveningSubmittedAt: null, createdAt: null, updatedAt: null, suggestions: [] }))] : storedRows;
  rowsToReturn.sort((a, b) => b.workDate.localeCompare(a.workDate) || a.employeeName.localeCompare(b.employeeName));
  const rows = rowsToReturn.slice(skip, skip + limit);
  return {
    data: rows,
    pagination: { page, limit, total: rowsToReturn.length, pages: Math.max(1, Math.ceil(rowsToReturn.length / limit)) },
    employees: matched.map(employee => ({ id: String(employee.userId), staffUserId: String(employee.userId), employeeId: employee.employeeId || "", employeeName: employee.name || "", department: employee.department || "", designation: employee.designation || "" })),
    departments,
    submissionWindows: { morning: { enabled: Boolean(preferences.morningUpdateEnabled), endTime: preferences.morningUpdateEndTime || "" }, evening: { enabled: Boolean(preferences.eveningUpdateEnabled), endTime: preferences.eveningUpdateEndTime || "" } },
    filters: { date: daily ? from : "", from, to, employeeId: employeeFilter, department: departmentFilter },
    timeZone
  };
}

export async function sendWorkSuggestion(admin, employeeId, workDate, body, dependencies = {}) {
  const { message } = validateWorkSuggestion(body);
  if (!mongoose.isValidObjectId(employeeId)) throw new HttpError(400, "INVALID_EMPLOYEE_ID", "Staff account is invalid.");
  if (!isDateKey(workDate)) throw new HttpError(400, "INVALID_WORK_DATE", "Date must use YYYY-MM-DD format.");
  if (workDate < currentWorkDate()) throw new HttpError(400, "PAST_SUGGESTION_DATE", "Work suggestions cannot be created for past dates.");
  const UserModel = dependencies.UserModel || User;
  const ReportModel = dependencies.ReportModel || DailyWorkReport;
  const NotificationModel = dependencies.NotificationModel || Notification;
  const Audit = dependencies.audit || writeAudit;
  const staff = await UserModel.findOne({ _id: employeeId, role: "staff", status: "active" }).select("_id name").lean();
  if (!staff) throw new HttpError(404, "STAFF_NOT_FOUND", "Active staff member not found.");
  const suggestionId = new mongoose.Types.ObjectId();
  const suggestion = { _id: suggestionId, adminId: admin._id, adminName: admin.name, message, createdAt: new Date(), readAt: null };
  const saved = await ReportModel.findOneAndUpdate(
    { employeeId: staff._id, workDate },
    { $setOnInsert: { employeeId: staff._id, workDate }, $push: { suggestions: suggestion } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  ).lean();
  if (!saved) throw new HttpError(409, "WORK_REPORT_CHANGED", "The daily update changed. Refresh and try again.");
  let notified = true;
  try {
    await NotificationModel.create({ employeeId: staff._id, title: "New admin work suggestion", body: `A work suggestion is available for ${workDate}. Open Daily Work Report to read it.`, kind: "work_suggestion", workDate });
  } catch (error) {
    notified = false;
    console.error("Work suggestion was saved but its notification could not be created", { name: error?.name, code: error?.code });
  }
  try { await Audit(admin._id, "daily_work_report.suggestion_sent", "DailyWorkReport", saved._id, { employeeId: String(staff._id), workDate, suggestionId: String(suggestionId) }); }
  catch (error) { console.error("Work suggestion was saved but its audit log could not be written", { name: error?.name, code: error?.code }); }
  return { id: String(suggestionId), employeeId: String(staff._id), workDate, adminId: String(admin._id), adminName: admin.name, message, createdAt: suggestion.createdAt, readAt: null, notified };
}

export async function markWorkSuggestionRead(user, suggestionId, dependencies = {}) {
  if (!mongoose.isValidObjectId(suggestionId)) throw new HttpError(400, "INVALID_SUGGESTION_ID", "Suggestion ID is invalid.");
  const ReportModel = dependencies.ReportModel || DailyWorkReport;
  const record = await ReportModel.findOneAndUpdate(
    { employeeId: user._id, "suggestions._id": suggestionId },
    { $set: { "suggestions.$.readAt": new Date() } },
    { new: true }
  ).lean();
  if (!record) throw new HttpError(404, "SUGGESTION_NOT_FOUND", "Work suggestion not found.");
  const suggestion = record.suggestions.find(item => String(item._id) === String(suggestionId));
  return { id: String(suggestion._id), readAt: suggestion.readAt };
}
