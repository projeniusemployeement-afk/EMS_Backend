import path from "node:path";
import mongoose from "mongoose";
import Attendance from "./attendance.model.js";
import Employee from "../employees/employees.model.js";
import User from "../users/users.model.js";
import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { dateField } from "../../shared/utils/validators.js";
import { localDateTimeParts, attendanceStatusFromSeconds } from "../../shared/utils/dateTime.js";
import { pagination } from "../../shared/utils/pagination.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import { validateAttendanceRange, validateLocationPayload } from "./attendance.validation.js";
import { optimizeAttendancePhoto } from "./photoProcessor.js";
import { persistPhotoRecord } from "./photoStorage.js";
import { reverseGeocodeLocation } from "./reverseGeocoder.js";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";
import LeaveRequest from "../leaves/leaves.model.js";
import CalendarEvent from "../calendar/calendar.model.js";
import { getMonthlyAttendance } from "./monthlyAttendance.service.js";
import { getMonthlyWorkingDays, getMonthlyWorkingDaysRange, saveMonthlyWorkingDays } from "./monthlyWorkingDays.service.js";
import MonthlyWorkingDays from "./monthlyWorkingDays.model.js";
import { applyAttendanceCorrection, createManualAttendanceSeed, listAttendanceCorrections } from "./attendanceCorrections.service.js";
import AttendanceCorrectionAudit from "./attendanceCorrectionAudit.model.js";
import { listAttendanceCorrectionRequests, reviewAttendanceCorrectionRequest, submitAttendanceCorrectionRequest } from "./attendanceCorrectionRequests.service.js";

const checkedInStatuses = new Set(["Present", "Grace Time", "Delayed"]);

export function resolveCheckInPolicy({ active, linkedEmployee, seconds, cutoffTime, approvedLeave, recordStatus, workingDaysConfigured, workingDate, holiday }) {
  const deadlineConfigured = typeof cutoffTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(cutoffTime);
  const [hour, minute] = deadlineConfigured ? cutoffTime.split(":").map(Number) : [0, 0];
  const cutoffPassed = deadlineConfigured && seconds >= hour * 3600 + minute * 60;
  let status = recordStatus || "";
  if (approvedLeave || recordStatus === "Leave") status = "Leave";
  else if (checkedInStatuses.has(recordStatus)) status = recordStatus;
  else if (holiday) status = "Holiday";
  else if (!workingDaysConfigured) status = "Not Configured";
  else if (!workingDate) status = "Non-working day";
  else if (!deadlineConfigured) status = "Deadline Not Configured";
  else if (recordStatus === "Absent" || cutoffPassed) status = "Absent";
  const checkInOpen = Boolean(active && linkedEmployee && deadlineConfigured && workingDaysConfigured && workingDate && !holiday && !approvedLeave && !recordStatus && !cutoffPassed);
  return { status, checkInOpen, cutoffPassed, deadlineConfigured };
}

export async function processAbsences(timeZone, now = new Date(), models = {}) {
  const AttendanceModel = models.AttendanceModel || Attendance;
  const EmployeeModel = models.EmployeeModel || Employee;
  const UserModel = models.UserModel || User;
  const LeaveModel = models.LeaveModel || LeaveRequest;
  const WorkingDaysModel = models.WorkingDaysModel || MonthlyWorkingDays;
  const CalendarModel = models.CalendarModel || CalendarEvent;
  const { date, seconds } = localDateTimeParts(now, timeZone);
  const currentDate = localDateTimeParts(new Date(), timeZone).date;
  if (date > currentDate) return { processed: 0, date };
  const clearUnfinalizedTodayAbsences = () => date === currentDate
    ? AttendanceModel.deleteMany?.({ workDate: date, status: "Absent", absenceReason: "cutoff", checkInAt: null, checkOutAt: null })
    : undefined;
  const configuredCutoff = (await UserModel.findOne({ role: "super_admin", status: "active" }).select("preferences.absenceCutoffTime").lean())?.preferences?.absenceCutoffTime;
  if (!configuredCutoff) {
    await clearUnfinalizedTodayAbsences();
    return { processed: 0, date, skipped: true, reason: "deadline_not_configured" };
  }
  const [hour, minute] = configuredCutoff.split(":").map(Number);
  if (seconds < hour * 3600 + minute * 60) {
    await clearUnfinalizedTodayAbsences();
    return { processed: 0, date, skipped: true, reason: "before_cutoff" };
  }
  const [workingDayConfiguration, holiday] = await Promise.all([
    WorkingDaysModel.findOne({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) }).select("workingDates").lean(),
    CalendarModel.findOne({ status: "Published", category: "Holiday", startDate: { $lte: date }, endDate: { $gte: date } }).select("title").lean()
  ]);
  if (!workingDayConfiguration) return { processed: 0, date, skipped: true, reason: "working_days_not_configured" };
  if (holiday || !workingDayConfiguration.workingDates.includes(date)) return { processed: 0, date, skipped: true, reason: holiday ? "holiday" : "non_working_date" };
  const activeUsers = await UserModel.find({ role: "staff", status: "active" }).select("_id").lean();
  const staffIds = activeUsers.map(item => item._id);
  const eligibleIds = await EmployeeModel.distinct("userId", { userId: { $in: staffIds }, status: { $ne: "Inactive" } });
  const eligibleSet = new Set(eligibleIds.map(String));
  const staff = activeUsers.filter(item => eligibleSet.has(String(item._id)));
  const leaveIds = await LeaveModel.distinct("employeeId", { status: "Approved", startDate: { $lte: date }, endDate: { $gte: date }, employeeId: { $in: staff.map(item => item._id) } });
  const leaveSet = new Set(leaveIds.map(String));
  // Re-read the shared deadline immediately before finalizing absences so an Admin extension
  // made while this scheduled pass was gathering employees can still take effect.
  const latestCutoff = (await UserModel.findOne({ role: "super_admin", status: "active" }).select("preferences.absenceCutoffTime").lean())?.preferences?.absenceCutoffTime;
  if (!latestCutoff) {
    await clearUnfinalizedTodayAbsences();
    return { processed: 0, date, skipped: true, reason: "deadline_not_configured" };
  }
  const [latestHour, latestMinute] = latestCutoff.split(":").map(Number);
  const absenceDeadlinePassed = seconds >= latestHour * 3600 + latestMinute * 60;
  if (!absenceDeadlinePassed) await clearUnfinalizedTodayAbsences();
  let processed = 0;
  for (const person of staff) {
    const onApprovedLeave = leaveSet.has(String(person._id));
    const existing = await AttendanceModel.findOne({ employeeId: person._id, workDate: date }).select("_id status").lean();
    if (onApprovedLeave) {
      if (existing?.status === "Absent") {
        const result = await AttendanceModel.updateOne({ _id: existing._id, status: "Absent" }, { $set: { status: "Leave", absenceReason: "approved_leave" } });
        if (result.matchedCount) processed += 1;
      } else if (!existing) {
        try {
          await AttendanceModel.create({ employeeId: person._id, workDate: date, status: "Leave", absenceReason: "approved_leave", checkInAt: null, checkInTime: "", checkOutAt: null, checkOutTime: "" });
          processed += 1;
        } catch (error) { if (error?.code !== 11000) throw error; }
      }
      continue;
    }
    if (existing || !absenceDeadlinePassed) continue;
    try {
      await AttendanceModel.create({ employeeId: person._id, workDate: date, status: "Absent", absenceReason: "cutoff", checkInAt: null, checkInTime: "", checkOutAt: null, checkOutTime: "" });
      processed += 1;
    } catch (error) { if (error?.code !== 11000) throw error; }
  }
  return { processed, date };
}

async function attendanceDto(items) {
  const ids = [...new Set(items.map(item => String(item.employeeId)))];
  const attendanceIds = items.filter(item => mongoose.Types.ObjectId.isValid(item._id)).map(item => item._id);
  const [employees, users, auditIds] = await Promise.all([
    Employee.find({ userId: { $in: ids } }).select("userId employeeId name department").lean(),
    User.find({ _id: { $in: ids } }).select("employeeId name department").lean(),
    AttendanceCorrectionAudit.distinct("attendanceId", { attendanceId: { $in: attendanceIds } })
  ]);
  const editedIds = new Set(auditIds.map(String));
  const byUser = new Map(employees.map(item => [String(item.userId), item]));
  const userById = new Map(users.map(item => [String(item._id), item]));
  return items.map(item => {
    const employee = byUser.get(String(item.employeeId));
    const user = userById.get(String(item.employeeId));
    return {
      id: String(item._id), employeeId: employee?.employeeId || user?.employeeId || String(item.employeeId), employeeName: employee?.name || user?.name || "Employee profile unavailable", department: employee?.department || user?.department || "", employeeLinkMissing: !employee,
      date: item.workDate, checkin: item.checkInTime, checkout: item.checkOutTime || "", status: item.status,
      location: item.location, incompleteCheckout: Boolean(item.checkInAt && !item.checkOutAt),
      hasPhoto: Boolean(item.photoStorageKey),
      gpsVerified: Boolean(item.location && Number.isFinite(item.location.latitude) && Number.isFinite(item.location.longitude) && Number.isFinite(item.location.accuracyMeters)),
      source: item.source || (item.checkInAt ? "employee_gps" : ""),
      adminEdited: Boolean(item.adminEditedAt || item.source === "admin_manual" || editedIds.has(String(item._id))),
      locationAddress: item.location?.address || item.manualAddress || "",
      workingHours: item.checkInAt && item.checkOutAt ? `${Math.floor(Math.max(0, item.checkOutAt - item.checkInAt) / 3600000)}h ${String(Math.floor((Math.max(0, item.checkOutAt - item.checkInAt) % 3600000) / 60000)).padStart(2, "0")}m` : item.checkInAt ? "Pending" : ""
    };
  });
}

export const listOwnAttendance = asyncHandler(async (request, response) => {
  validateAttendanceRange(request.query);
  const { page, limit, skip } = pagination(request.query);
  const filter = { employeeId: request.user._id };
  if (request.query.from) filter.workDate = { ...filter.workDate, $gte: dateField(request.query.from, "from") };
  if (request.query.to) filter.workDate = { ...filter.workDate, $lte: dateField(request.query.to, "to") };
  const [items, total] = await Promise.all([Attendance.find(filter).sort({ workDate: -1 }).skip(skip).limit(limit).lean(), Attendance.countDocuments(filter)]);
  response.json({ data: await attendanceDto(items), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

export const monthlyAttendance = asyncHandler(async (request, response) => {
  response.json({ data: await getMonthlyAttendance(request.user, request.query, request.app.locals.timeZone) });
});

export const readMonthlyWorkingDays = asyncHandler(async (request, response) => {
  response.json({ data: await getMonthlyWorkingDays(request.user, request.params.month) });
});

export const readMonthlyWorkingDaysRange = asyncHandler(async (request, response) => {
  response.json({ data: await getMonthlyWorkingDaysRange(request.user, request.query.from, request.query.to) });
});

export const writeMonthlyWorkingDays = asyncHandler(async (request, response) => {
  response.json({ data: await saveMonthlyWorkingDays(request.user, request.params.month, request.body) });
});

export const listOrganizationAttendance = asyncHandler(async (request, response) => {
  await processAbsences(request.app.locals.timeZone);
  validateAttendanceRange(request.query);
  const { page, limit, skip } = pagination(request.query);
  const filter = {};
  if (request.query.from || request.query.to) {
    filter.workDate = {};
    if (request.query.from) filter.workDate.$gte = dateField(request.query.from, "from");
    if (request.query.to) filter.workDate.$lte = dateField(request.query.to, "to");
  }
  if (request.query.employeeId) {
    const employee = await Employee.findOne({ employeeId: String(request.query.employeeId).toLowerCase() }).select("userId").lean();
    filter.employeeId = employee?.userId || null;
  }
  if (request.query.department) {
    const staff = await Employee.find({ department: request.query.department }).select("userId").lean();
    filter.employeeId = { $in: staff.map(item => item.userId) };
  }
  if (request.query.status) filter.status = request.query.status;
  if (request.query.source && !["employee", "admin"].includes(request.query.source)) throw new HttpError(400, "INVALID_ATTENDANCE_SOURCE", "Attendance source filter is invalid.");
  if (request.query.source) {
    const candidateIds = await Attendance.distinct("_id", filter);
    const auditedIds = candidateIds.length ? await AttendanceCorrectionAudit.distinct("attendanceId", { attendanceId: { $in: candidateIds } }) : [];
    if (request.query.source === "employee") Object.assign(filter, { source: "employee_gps", adminEditedAt: null, _id: { $nin: auditedIds } });
    else filter.$or = [{ source: "admin_manual" }, { adminEditedAt: { $ne: null } }, { _id: { $in: auditedIds } }];
  }
  if (request.query.status === "Leave" || request.query.onLeave === "true") {
    const date = dateField(request.query.date, "date");
    const leaveIds = await LeaveRequest.distinct("employeeId", { status: "Approved", startDate: { $lte: date }, endDate: { $gte: date } });
    const activeStaff = await User.find({ _id: { $in: leaveIds }, role: "staff", status: "active" }).select("_id").lean();
    const activeIds = await Employee.distinct("userId", { userId: { $in: activeStaff.map(item => item._id) }, status: { $ne: "Inactive" } });
    const leaveRecords = await Attendance.find({ employeeId: { $in: activeIds }, workDate: date }).lean();
    const existing = new Set(leaveRecords.map(item => String(item.employeeId)));
    const missing = activeIds.filter(id => !existing.has(String(id)));
    const virtual = missing.map(employeeId => ({ _id: `leave-${employeeId}`, employeeId, workDate: date, status: "Leave", checkInTime: "", checkOutTime: "", checkInAt: null, checkOutAt: null }));
    const items = [...leaveRecords.map(item => ({ ...item, status: "Leave" })), ...virtual];
    const total = items.length;
    const selected = items.slice(skip, skip + limit);
    response.json({ data: await attendanceDto(selected), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
    return;
  }
  const [items, total] = await Promise.all([Attendance.find(filter).sort({ workDate: -1, checkInAt: -1 }).skip(skip).limit(limit).lean(), Attendance.countDocuments(filter)]);
  response.json({ data: await attendanceDto(items), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

export const correctAttendance = timeZone => asyncHandler(async (request, response) => {
  const { record, audit } = await applyAttendanceCorrection({ attendanceId: request.params.attendanceId, input: request.body, admin: request.user, timeZone });
  await writeAudit(request.user._id, "attendance.corrected", "Attendance", record._id, { auditId: String(audit._id), reason: request.body.reason });
  response.json({ data: { ...(await attendanceDto([record]))[0], auditId: String(audit._id) } });
});

export const createManualAttendance = timeZone => asyncHandler(async (request, response) => {
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !["employeeId", "date", "reason", "checkIn", "checkOut", "address"].includes(key))) throw new HttpError(400, "INVALID_FIELD", "Only employee, date, check-in, check-out, address and reason may be supplied.");
  if (["employeeId", "date", "reason", "checkIn"].some(key => typeof body[key] !== "string") || ["checkOut", "address"].some(key => body[key] !== undefined && typeof body[key] !== "string")) throw new HttpError(400, "INVALID_FIELD", "Attendance correction fields must be text values.");
  const employeeKey = body.employeeId.trim();
  const date = dateField(body.date, "attendance date");
  const reason = body.reason.trim();
  const checkIn = body.checkIn.trim();
  const checkOut = (body.checkOut || "").trim();
  if (!employeeKey || !reason || !checkIn) throw new HttpError(400, "REQUIRED_FIELD", "Employee, attendance date, check-in time and correction reason are required.");
  const escapedEmployeeKey = employeeKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const employee = await Employee.findOne({ employeeId: { $regex: `^${escapedEmployeeKey}$`, $options: "i" }, status: { $ne: "Inactive" } }).select("userId").lean();
  if (!employee?.userId) throw new HttpError(404, "EMPLOYEE_NOT_FOUND", "The selected active employee could not be found.");
  const staff = await User.findOne({ _id: employee.userId, role: "staff", status: "active" }).select("_id").lean();
  if (!staff) throw new HttpError(409, "EMPLOYEE_INACTIVE", "Attendance can only be manually marked for an active Staff account.");
  const [workingDays, holiday, leave] = await Promise.all([
    MonthlyWorkingDays.findOne({ year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)) }).select("workingDates").lean(),
    CalendarEvent.findOne({ status: "Published", category: "Holiday", startDate: { $lte: date }, endDate: { $gte: date } }).select("title").lean(),
    LeaveRequest.exists({ employeeId: staff._id, status: "Approved", startDate: { $lte: date }, endDate: { $gte: date } })
  ]);
  if (!workingDays) throw new HttpError(409, "WORKING_DAYS_NOT_CONFIGURED", "Working days must be configured for this month before attendance can be marked.");
  if (!workingDays.workingDates.includes(date)) throw new HttpError(409, "NON_WORKING_DAY", "Attendance cannot be manually marked on a configured non-working day.");
  if (holiday) throw new HttpError(409, "COMPANY_HOLIDAY", "Attendance cannot be manually marked on a published company holiday.");
  if (leave) throw new HttpError(409, "ON_APPROVED_LEAVE", "Attendance cannot be manually marked during approved leave.");
  const existing = await Attendance.findOne({ employeeId: staff._id, workDate: date }).select("_id status").lean();
  if (existing && existing.status !== "Absent") throw new HttpError(409, "ATTENDANCE_DATE_CONFLICT", "This employee already has attendance recorded for that date.");
  let record = existing ? await Attendance.findById(existing._id) : await createManualAttendanceSeed({ employeeUserId: staff._id, date });
  try {
    const { record: saved, audit } = await applyAttendanceCorrection({ attendanceId: record._id, input: { checkIn, checkOut, address: body.address || "", reason }, admin: request.user, timeZone, action: existing ? "updated" : "manual_created" });
    await writeAudit(request.user._id, "attendance.corrected", "Attendance", saved._id, { auditId: String(audit._id), reason });
    response.status(existing ? 200 : 201).json({ data: { ...(await attendanceDto([saved]))[0], auditId: String(audit._id) } });
  } catch (error) {
    if (!existing) await Attendance.deleteOne({ _id: record._id, status: "Absent", checkInAt: null });
    throw error;
  }
});

export const attendanceCorrectionHistory = asyncHandler(async (request, response) => {
  if (!mongoose.Types.ObjectId.isValid(request.params.attendanceId)) throw new HttpError(400, "INVALID_ATTENDANCE_ID", "The attendance record ID is invalid.");
  const record = await Attendance.findById(request.params.attendanceId).select("_id").lean();
  if (!record) throw new HttpError(404, "ATTENDANCE_NOT_FOUND", "The attendance record could not be found.");
  const history = await listAttendanceCorrections(record._id, AttendanceCorrectionAudit);
  response.set("Cache-Control", "private, no-store");
  response.json({ data: history });
});

export const listAttendanceAuditHistory = asyncHandler(async (request, response) => {
  validateAttendanceRange(request.query);
  validateAttendanceRange({ from: request.query.modifiedFrom, to: request.query.modifiedTo });
  const { page, limit, skip } = pagination(request.query);
  const filter = {};
  const and = [];
  if (request.query.from || request.query.to) {
    const range = {};
    if (request.query.from) range.$gte = dateField(request.query.from, "from");
    if (request.query.to) range.$lte = dateField(request.query.to, "to");
    and.push({ $or: [{ workDate: range }, { workDate: { $exists: false }, "previousValues.date": range }] });
  }
  if (request.query.modifiedFrom || request.query.modifiedTo) {
    const modified = {};
    if (request.query.modifiedFrom) modified.$gte = new Date(`${dateField(request.query.modifiedFrom, "modifiedFrom")}T00:00:00.000Z`);
    if (request.query.modifiedTo) modified.$lte = new Date(`${dateField(request.query.modifiedTo, "modifiedTo")}T23:59:59.999Z`);
    and.push({ modifiedAt: modified });
  }
  if (request.query.asOf) {
    const asOf = new Date(request.query.asOf);
    if (!Number.isFinite(asOf.valueOf())) throw new HttpError(400, "INVALID_AUDIT_SNAPSHOT", "The audit snapshot timestamp is invalid.");
    and.push({ modifiedAt: { $lte: asOf } });
  }
  const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (request.query.employeeSearch) {
    const expression = new RegExp(escapeRegex(String(request.query.employeeSearch).trim()), "i");
    and.push({ $or: [{ employeeId: expression }, { employeeName: expression }] });
  } else if (request.query.employeeId) filter.employeeId = String(request.query.employeeId).trim();
  if (request.query.adminSearch) {
    const search = String(request.query.adminSearch).trim();
    const expression = new RegExp(escapeRegex(search), "i");
    const matchingAdmins = await User.find({ $or: [{ name: expression }, { employeeId: expression }], role: { $in: ["admin", "super_admin"] } }).select("_id").lean();
    const adminIds = matchingAdmins.map(item => item._id);
    if (mongoose.Types.ObjectId.isValid(search)) adminIds.push(search);
    and.push({ $or: [{ adminName: expression }, { adminId: { $in: adminIds } }] });
  }
  if (request.query.adminId) {
    if (mongoose.Types.ObjectId.isValid(request.query.adminId)) filter.adminId = request.query.adminId;
    else {
      const loginId = escapeRegex(String(request.query.adminId).trim());
      const admin = await User.findOne({ employeeId: { $regex: `^${loginId}$`, $options: "i" }, role: { $in: ["admin", "super_admin"] } }).select("_id").lean();
      filter.adminId = admin?._id || null;
    }
  }
  if (request.query.action) filter.action = String(request.query.action).trim();
  if (and.length) filter.$and = and;
  const [items, total, oldest] = await Promise.all([
    AttendanceCorrectionAudit.find(filter).sort({ modifiedAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    AttendanceCorrectionAudit.countDocuments(filter),
    AttendanceCorrectionAudit.findOne({}).sort({ modifiedAt: 1 }).select("modifiedAt").lean()
  ]);
  const admins = await User.find({ _id: { $in: [...new Set(items.map(item => String(item.adminId)))] } }).select("_id employeeId role").lean();
  const adminIds = new Map(admins.map(item => [String(item._id), item]));
  response.set("Cache-Control", "private, no-store");
  response.json({ data: items.map(item => ({ ...item, adminEmployeeId: adminIds.get(String(item.adminId))?.employeeId || "", adminRole: item.adminRole || adminIds.get(String(item.adminId))?.role || "" })), pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 }, historySince: oldest?.modifiedAt || null });
});

export const createAttendanceCorrectionRequest = asyncHandler(async (request, response) => {
  const saved = await submitAttendanceCorrectionRequest(request.user, request.body);
  response.status(201).json({ data: saved });
});

export const getAttendanceCorrectionRequests = asyncHandler(async (request, response) => {
  response.json({ data: await listAttendanceCorrectionRequests(request.user, request.query) });
});

export const reviewAttendanceCorrection = timeZone => asyncHandler(async (request, response) => {
  const saved = await reviewAttendanceCorrectionRequest({ requestId: request.params.requestId, admin: request.user, status: request.body?.status, reason: request.body?.reason, timeZone });
  response.json({ data: saved });
});

export const getTodayAttendance = timeZone => asyncHandler(async (request, response) => {
  await processAbsences(timeZone);
  const { date } = localDateTimeParts(new Date(), timeZone);
  const record = await Attendance.findOne({ employeeId: request.user._id, workDate: date }).lean();
  response.json({ data: record ? (await attendanceDto([record]))[0] : null });
});

export const getCheckInEligibility = timeZone => asyncHandler(async (request, response) => {
  const now = new Date();
  await processAbsences(timeZone, now);
  const parts = localDateTimeParts(now, timeZone);
  const owner = await User.findOne({ role: "super_admin", status: "active" }).select("preferences.absenceCutoffTime").lean();
  const cutoffTime = owner?.preferences?.absenceCutoffTime || "";
  const [leave, record, employee, workingDayConfiguration, holiday] = await Promise.all([
    LeaveRequest.exists({ employeeId: request.user._id, status: "Approved", startDate: { $lte: parts.date }, endDate: { $gte: parts.date } }),
    Attendance.findOne({ employeeId: request.user._id, workDate: parts.date }).select("status checkInTime checkOutTime").lean(),
    Employee.exists({ userId: request.user._id, status: { $ne: "Inactive" } }),
    MonthlyWorkingDays.findOne({ year: Number(parts.date.slice(0, 4)), month: Number(parts.date.slice(5, 7)) }).select("workingDates").lean(),
    CalendarEvent.findOne({ status: "Published", category: "Holiday", startDate: { $lte: parts.date }, endDate: { $gte: parts.date } }).select("title").lean()
  ]);
  const policy = resolveCheckInPolicy({ active: request.user.status === "active", linkedEmployee: Boolean(employee), seconds: parts.seconds, cutoffTime, approvedLeave: Boolean(leave), recordStatus: record?.status || "", workingDaysConfigured: Boolean(workingDayConfiguration), workingDate: Boolean(workingDayConfiguration?.workingDates?.includes(parts.date)), holiday: Boolean(holiday) });
  response.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
  response.json({ data: { date: parts.date, cutoffTime, checkInOpen: policy.checkInOpen, status: policy.status, holidayTitle: holiday?.title || "", checkin: record?.checkInTime || "", checkout: record?.checkOutTime || "" } });
});

export const checkIn = (photoStorage, timeZone, geocoderConfig = {}) => asyncHandler(async (request, response) => {
  if (request.user.status !== "active") throw new HttpError(403, "ACCOUNT_INACTIVE", "Inactive accounts cannot check in.");
  const linkedEmployee = await Employee.exists({ userId: request.user._id, status: { $ne: "Inactive" } });
  if (!linkedEmployee) throw new HttpError(409, "EMPLOYEE_LINK_REQUIRED", "Your Staff account is not linked to an employee profile. Ask an administrator to link it before checking in.");
  if (!request.file?.buffer) throw new HttpError(400, "PHOTO_REQUIRED", "Capture and attach a check-in photo.");
  const location = validateLocationPayload(request.body || {});
  location.address = await reverseGeocodeLocation(location, geocoderConfig);
  const photo = await optimizeAttendancePhoto(request.file.buffer);
  const now = new Date();
  const parts = localDateTimeParts(now, timeZone);
  await processAbsences(timeZone, now);
  const settingsOwner = await User.findOne({ role: "super_admin", status: "active" }).select("preferences.absenceCutoffTime").lean();
  const cutoff = settingsOwner?.preferences?.absenceCutoffTime || "";
  const [leave, existingRecord, workingDayConfiguration, holiday] = await Promise.all([
    LeaveRequest.exists({ employeeId: request.user._id, status: "Approved", startDate: { $lte: parts.date }, endDate: { $gte: parts.date } }),
    Attendance.findOne({ employeeId: request.user._id, workDate: parts.date }).select("status").lean(),
    MonthlyWorkingDays.findOne({ year: Number(parts.date.slice(0, 4)), month: Number(parts.date.slice(5, 7)) }).select("workingDates").lean(),
    CalendarEvent.findOne({ status: "Published", category: "Holiday", startDate: { $lte: parts.date }, endDate: { $gte: parts.date } }).select("title").lean()
  ]);
  const policy = resolveCheckInPolicy({ active: true, linkedEmployee: true, seconds: parts.seconds, cutoffTime: cutoff, approvedLeave: Boolean(leave), recordStatus: existingRecord?.status || "", workingDaysConfigured: Boolean(workingDayConfiguration), workingDate: Boolean(workingDayConfiguration?.workingDates?.includes(parts.date)), holiday: Boolean(holiday) });
  if (policy.status === "Leave") throw new HttpError(409, "ON_APPROVED_LEAVE", "You are marked on approved leave today.");
  if (policy.status === "Holiday") throw new HttpError(409, "COMPANY_HOLIDAY", `Check-in is unavailable on the company holiday${holiday?.title ? `: ${holiday.title}.` : "."}`);
  if (policy.status === "Not Configured") throw new HttpError(409, "WORKING_DAYS_NOT_CONFIGURED", "Check-in is unavailable because working days have not been configured for this month.");
  if (policy.status === "Non-working day") throw new HttpError(409, "NON_WORKING_DAY", "Check-in is unavailable on a configured non-working day.");
  if (!policy.deadlineConfigured) throw new HttpError(409, "DEADLINE_NOT_CONFIGURED", "Check-in is unavailable because the organization has not configured an attendance deadline.");
  if (checkedInStatuses.has(existingRecord?.status)) throw new HttpError(409, "ALREADY_CHECKED_IN", "A check-in already exists for today.");
  if (!policy.checkInOpen) {
    throw new HttpError(409, "CHECK_IN_CLOSED", "Check-in is closed for today. Your attendance has been marked absent.");
  }
  let photoFileId;
  try {
    photoFileId = await photoStorage.put(photo.buffer, photo.contentType);
  } catch {
    throw new HttpError(503, "PHOTO_STORAGE_UNAVAILABLE", "Attendance photo storage is temporarily unavailable. No check-in was recorded; please retry later.");
  }
  try {
    const record = await persistPhotoRecord(photoStorage, photoFileId, async () => {
      const attendanceData = { checkInAt: now, checkInTime: parts.time, checkOutAt: null, checkOutTime: "", status: attendanceStatusFromSeconds(parts.seconds), source: "employee_gps", photoStorageKey: photoFileId, photoMimeType: photo.contentType, photoSizeBytes: photo.sizeBytes, photoWidth: photo.width, photoHeight: photo.height, photoUploadedAt: now, location, absenceReason: "" };
      const existingAbsence = await Attendance.findOneAndUpdate({ employeeId: request.user._id, workDate: parts.date, status: "Absent" }, { $set: attendanceData }, { new: true, runValidators: true, setDefaultsOnInsert: false });
      const savedRecord = existingAbsence || await Attendance.create({ employeeId: request.user._id, workDate: parts.date, ...attendanceData });
      return savedRecord;
    });
    await writeAudit(request.user._id, "attendance.check_in", "Attendance", record._id, { workDate: parts.date });
    if (record.status === "Delayed") await notifyAdmins({ kind: "attendance", title: "Delayed Check-in", body: `${request.user.name} had a delayed check-in on ${parts.date}.`, relatedEntityId: record._id, relatedEntityType: "Attendance", actionUrl: "/attendance", dedupeKey: `attendance:${record._id}:delayed` });
    response.status(201).json({ data: (await attendanceDto([record]))[0] });
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, "ALREADY_CHECKED_IN", "A check-in already exists for today.");
    throw error;
  }
});

export const getAttendancePhoto = (photoStorage, AttendanceModel = Attendance) => asyncHandler(async (request, response) => {
  const { attendanceId } = request.params;
  if (!/^[\da-f]{24}$/i.test(attendanceId) || !mongoose.Types.ObjectId.isValid(attendanceId)) throw new HttpError(400, "INVALID_ATTENDANCE_ID", "The attendance record ID is invalid.");
  const record = await AttendanceModel.findById(attendanceId).select("employeeId photoStorageKey photoMimeType").lean();
  if (!record) throw new HttpError(404, "ATTENDANCE_NOT_FOUND", "The attendance record could not be found.");
  if (request.user.role === "staff" && String(record.employeeId) !== String(request.user._id)) throw new HttpError(403, "PHOTO_FORBIDDEN", "You can only view your own attendance photo.");
  if (!record.photoStorageKey) throw new HttpError(404, "PHOTO_NOT_FOUND", "No check-in photo is attached to this attendance record.");
  let image;
  try {
    image = await photoStorage.get(record.photoStorageKey);
  } catch (error) {
    if (["NoSuchKey", "NotFound", "ENOENT", "FileNotFound"].includes(error?.name) || error?.code === "PHOTO_NOT_FOUND" || error?.$metadata?.httpStatusCode === 404) throw new HttpError(404, "PHOTO_NOT_FOUND", "The stored attendance photo is unavailable.");
    throw new HttpError(503, "PHOTO_STORAGE_UNAVAILABLE", "The attendance photo is temporarily unavailable.");
  }
  const extension = path.extname(record.photoStorageKey).toLowerCase();
  const legacyTypeByExtension = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
  const contentType = record.photoMimeType === "image/webp" ? "image/webp" : legacyTypeByExtension[extension] || "application/octet-stream";
  const filename = contentType === "image/webp" ? "attendance-photo.webp" : contentType === "image/jpeg" ? "attendance-photo.jpg" : contentType === "image/png" ? "attendance-photo.png" : "attendance-photo.bin";
  response.set({ "Content-Type": contentType, "Content-Length": String(image.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": `inline; filename=${filename}` });
  response.status(200).send(image);
});

export const checkOut = timeZone => asyncHandler(async (request, response) => {
  const now = new Date();
  const { date, time } = localDateTimeParts(now, timeZone);
  const record = await Attendance.findOneAndUpdate({ employeeId: request.user._id, workDate: date, checkOutAt: null }, { $set: { checkOutAt: now, checkOutTime: time } }, { new: true, runValidators: true });
  if (!record) {
    const existing = await Attendance.exists({ employeeId: request.user._id, workDate: date });
    throw new HttpError(existing ? 409 : 404, existing ? "ALREADY_CHECKED_OUT" : "CHECK_IN_REQUIRED", existing ? "Checkout has already been completed." : "Check in today before checking out.");
  }
  await writeAudit(request.user._id, "attendance.check_out", "Attendance", record._id, { workDate: date });
  response.json({ data: (await attendanceDto([record]))[0] });
});
