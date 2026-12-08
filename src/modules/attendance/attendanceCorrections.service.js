import mongoose from "mongoose";
import Attendance from "./attendance.model.js";
import Employee from "../employees/employees.model.js";
import AttendanceCorrectionAudit from "./attendanceCorrectionAudit.model.js";
import LeaveRequest from "../leaves/leaves.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { dateField, text } from "../../shared/utils/validators.js";
import { attendanceStatusFromSeconds, localDateTimeParts, parseClock } from "../../shared/utils/dateTime.js";

const editableFields = new Set(["date", "checkIn", "checkOut", "location", "address"]);
const editableStatuses = new Set(["Present", "Grace Time", "Delayed", "Absent", "Permission", "Leave"]);
const snapshot = record => ({ date: record.workDate, checkIn: record.checkInTime || "", checkOut: record.checkOutTime || "", checkInAt: record.checkInAt || null, checkOutAt: record.checkOutAt || null, location: record.location || null, address: record.location?.address || record.manualAddress || "", status: record.status, source: record.source || (record.checkInAt ? "employee_gps" : "") });

function toZonedDate(date, time, timeZone) {
  const seconds = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time) ? parseClock(time) : null;
  if (seconds === null) throw new HttpError(400, "INVALID_TIME", "Attendance times must use 24-hour HH:mm or HH:mm:ss format.");
  const normalized = `${time.length === 5 ? `${time}:00` : time}`;
  const target = new Date(`${date}T${normalized}Z`).valueOf();
  let guess = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = localDateTimeParts(new Date(guess), timeZone);
    const local = new Date(`${parts.date}T${parts.time}Z`).valueOf();
    guess += target - local;
  }
  if (localDateTimeParts(new Date(guess), timeZone).date !== date || localDateTimeParts(new Date(guess), timeZone).time !== normalized) throw new HttpError(400, "INVALID_TIME", "That local time is not valid in the organization time zone.");
  return new Date(guess);
}

export async function applyAttendanceCorrection({ attendanceId, input, admin, timeZone, action = "updated", models = {} }) {
  const AttendanceModel = models.AttendanceModel || Attendance;
  const EmployeeModel = models.EmployeeModel || Employee;
  const AuditModel = models.AuditModel || AttendanceCorrectionAudit;
  const LeaveModel = models.LeaveModel || LeaveRequest;
  if (!mongoose.isValidObjectId(attendanceId)) throw new HttpError(400, "INVALID_ATTENDANCE_ID", "The attendance record ID is invalid.");
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => ![...editableFields, "status", "reason"].includes(key))) throw new HttpError(400, "INVALID_FIELD", "Only attendance date, status, times, address, location and reason may be changed.");
  const reason = text(input.reason, "correction reason", { max: 1000, optional: true });
  if (!reason) throw new HttpError(400, "REQUIRED_FIELD", "A correction reason is required.");
  if (Object.keys(input).every(key => key === "reason")) throw new HttpError(400, "EMPTY_CORRECTION", "Provide at least one attendance field to correct.");
  const record = await AttendanceModel.findById(attendanceId);
  if (!record) throw new HttpError(404, "ATTENDANCE_NOT_FOUND", "The attendance record could not be found.");
  const previousValues = snapshot(record);
  const previousAdminEditedAt = record.adminEditedAt || null;
  const previousAdminEditedBy = record.adminEditedBy || null;
  const nextDate = input.date !== undefined ? dateField(input.date, "attendance date") : record.workDate;
  if (nextDate !== record.workDate) {
    const duplicate = await AttendanceModel.exists({ employeeId: record.employeeId, workDate: nextDate, _id: { $ne: record._id } });
    if (duplicate) throw new HttpError(409, "ATTENDANCE_DATE_CONFLICT", "This employee already has an attendance record for that date.");
  }
  const nextCheckIn = input.checkIn !== undefined ? String(input.checkIn).trim() : record.checkInTime || "";
  const nextCheckOut = input.checkOut !== undefined ? String(input.checkOut).trim() : record.checkOutTime || "";
  const nextStatus = input.status !== undefined ? input.status : (nextCheckIn ? null : record.status);
  if (input.status !== undefined && !editableStatuses.has(input.status)) throw new HttpError(400, "INVALID_STATUS", "Select a supported attendance status.");
  if (input.status === "Leave" && !await LeaveModel.exists({ employeeId: record.employeeId, status: "Approved", startDate: { $lte: nextDate }, endDate: { $gte: nextDate } })) throw new HttpError(409, "APPROVED_LEAVE_REQUIRED", "Leave status can only be selected for an approved leave date.");
  if (nextCheckIn && parseClock(nextCheckIn) === null || nextCheckOut && parseClock(nextCheckOut) === null) throw new HttpError(400, "INVALID_TIME", "Attendance times must use 24-hour HH:mm or HH:mm:ss format.");
  if (nextCheckOut && !nextCheckIn) throw new HttpError(400, "CHECK_IN_REQUIRED", "A check-in is required before a check-out can be recorded.");
  if (["Present", "Grace Time", "Delayed"].includes(nextStatus) && !nextCheckIn) throw new HttpError(400, "CHECK_IN_REQUIRED", "A check-in time is required for this attendance status.");
  if (["Absent", "Permission", "Leave"].includes(nextStatus) && (nextCheckIn || nextCheckOut)) throw new HttpError(400, "STATUS_TIME_CONFLICT", "Clear check-in and check-out times before selecting Absent, Permission or Leave.");
  const checkInAt = nextCheckIn ? toZonedDate(nextDate, nextCheckIn, timeZone) : null;
  let checkOutAt = nextCheckOut ? toZonedDate(nextDate, nextCheckOut, timeZone) : null;
  if (checkInAt && checkOutAt && checkOutAt < checkInAt) throw new HttpError(400, "CHECK_OUT_BEFORE_CHECK_IN", "Check-out cannot be earlier than check-in.");
  const normalizedIn = checkInAt ? localDateTimeParts(checkInAt, timeZone).time : "";
  const normalizedOut = checkOutAt ? localDateTimeParts(checkOutAt, timeZone).time : "";
  if (["Present", "Grace Time", "Delayed"].includes(nextStatus) && attendanceStatusFromSeconds(parseClock(normalizedIn)) !== nextStatus) throw new HttpError(400, "STATUS_TIME_MISMATCH", "The selected attendance status does not match the actual check-in time.");
  const updatedValues = {
    workDate: nextDate,
    checkInTime: normalizedIn,
    checkInAt,
    checkOutTime: normalizedOut,
    checkOutAt,
    status: nextStatus || (checkInAt ? attendanceStatusFromSeconds(parseClock(normalizedIn)) : record.status),
    ...(input.location !== undefined ? { location: validateAdminLocation(input.location) } : {}),
    ...(input.address !== undefined ? (record.location ? { location: { ...(record.location.toObject ? record.location.toObject() : record.location), address: validateAdminAddress(input.address) } } : { manualAddress: validateAdminAddress(input.address) }) : {}),
    adminEditedAt: new Date(), adminEditedBy: admin._id,
    ...(!record.checkInAt && checkInAt ? { source: "admin_manual" } : {})
  };
  record.set(updatedValues);
  try { await record.save(); }
  catch (error) {
    if (error?.code === 11000) throw new HttpError(409, "ATTENDANCE_DATE_CONFLICT", "This employee already has an attendance record for that date.");
    if (error?.name === "VersionError") throw new HttpError(409, "ATTENDANCE_CHANGED", "This attendance record changed while the correction was being saved. Reload it and try again.");
    throw error;
  }
  const employee = await EmployeeModel.findOne({ userId: record.employeeId }).select("employeeId name").lean();
  const updatedSnapshot = snapshot(record);
  const changedFields = Object.keys(previousValues).filter(field => JSON.stringify(previousValues[field]) !== JSON.stringify(updatedSnapshot[field]));
  let audit;
  try { audit = await AuditModel.create({ attendanceId: record._id, employeeId: employee?.employeeId || String(record.employeeId), employeeName: employee?.name || "", workDate: previousValues.date, adminId: admin._id, adminName: admin.name, adminRole: admin.role, action, changedFields, previousValues, updatedValues: updatedSnapshot, reason, modifiedAt: new Date() }); }
  catch (error) {
    record.set({ workDate: previousValues.date, checkInTime: previousValues.checkIn, checkInAt: previousValues.checkInAt, checkOutTime: previousValues.checkOut, checkOutAt: previousValues.checkOutAt, location: previousValues.location, manualAddress: previousValues.location ? "" : previousValues.address, status: previousValues.status, source: previousValues.source, adminEditedAt: previousAdminEditedAt, adminEditedBy: previousAdminEditedBy });
    try { await record.save(); } catch { throw new HttpError(500, "ATTENDANCE_AUDIT_ROLLBACK_FAILED", "The correction audit could not be saved and the attendance record could not be restored. Administrator review is required."); }
    throw error;
  }
  return { record, audit };
}

export async function createManualAttendanceSeed({ employeeUserId, date, models = {} }) {
  const AttendanceModel = models.AttendanceModel || Attendance;
  try {
    return await AttendanceModel.create({ employeeId: employeeUserId, workDate: date, status: "Absent", source: "admin_manual", absenceReason: "", checkInAt: null, checkInTime: "", checkOutAt: null, checkOutTime: "" });
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, "ATTENDANCE_DATE_CONFLICT", "An attendance record already exists for this employee and date.");
    throw error;
  }
}

function validateAdminAddress(value) {
  if (typeof value !== "string" || value.length > 500) throw new HttpError(400, "INVALID_ADDRESS", "The address must be 500 characters or fewer.");
  return value.trim();
}

function validateAdminLocation(value) {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["latitude", "longitude", "accuracyMeters", "capturedAt", "address"].includes(key))) throw new HttpError(400, "INVALID_LOCATION", "Location must contain valid GPS coordinates and an optional address.");
  const { latitude, longitude, accuracyMeters, capturedAt, address = "" } = value;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180 || !Number.isFinite(accuracyMeters) || accuracyMeters < 0 || accuracyMeters > 10000) throw new HttpError(400, "INVALID_LOCATION", "Location coordinates or accuracy are invalid.");
  const captured = new Date(capturedAt);
  if (!Number.isFinite(captured.valueOf()) || typeof address !== "string" || address.length > 500) throw new HttpError(400, "INVALID_LOCATION", "Location capture time or address is invalid.");
  return { latitude, longitude, accuracyMeters, capturedAt: captured, address };
}

export async function listAttendanceCorrections(attendanceId, AuditModel = AttendanceCorrectionAudit) {
  return AuditModel.find({ attendanceId }).sort({ modifiedAt: -1 }).lean();
}
