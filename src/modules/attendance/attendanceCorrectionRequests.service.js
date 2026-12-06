import mongoose from "mongoose";
import Attendance from "./attendance.model.js";
import AttendanceCorrectionRequest from "./attendanceCorrectionRequest.model.js";
import { applyAttendanceCorrection } from "./attendanceCorrections.service.js";
import Employee from "../employees/employees.model.js";
import Notification from "../notifications/notifications.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { dateField, text } from "../../shared/utils/validators.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";

export async function submitAttendanceCorrectionRequest(user, input, models = {}) {
  const RequestModel = models.RequestModel || AttendanceCorrectionRequest;
  const AttendanceModel = models.AttendanceModel || Attendance;
  const workDate = dateField(input?.date, "attendance date");
  const reason = text(input?.reason, "correction reason", { max: 1000 });
  const requestedValues = input?.requestedValues;
  if (!requestedValues || typeof requestedValues !== "object" || Array.isArray(requestedValues) || Object.keys(requestedValues).some(key => !["checkIn", "checkOut"].includes(key)) || !Object.keys(requestedValues).length) throw new HttpError(400, "INVALID_CORRECTION", "Provide a requested check-in or check-out time.");
  const current = await AttendanceModel.findOne({ employeeId: user._id, workDate }).select("_id").lean();
  try {
    const created = await RequestModel.create({ employeeId: user._id, attendanceId: current?._id || null, workDate, requestedValues, reason, status: "Pending" });
    if (RequestModel === AttendanceCorrectionRequest) await notifyAdmins({ kind: "attendance", title: "Attendance Correction Request", body: `${user.name} requested an attendance correction for ${workDate}.`, relatedEntityId: created._id, relatedEntityType: "AttendanceCorrectionRequest", actionUrl: "/attendance", dedupeKey: `attendance-correction:${created._id}:pending` });
    return created;
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, "PENDING_CORRECTION_EXISTS", "A pending correction request already exists for this date.");
    throw error;
  }
}

export async function reviewAttendanceCorrectionRequest({ requestId, admin, status, reason = "", timeZone, models = {} }) {
  const RequestModel = models.RequestModel || AttendanceCorrectionRequest;
  const AttendanceModel = models.AttendanceModel || Attendance;
  const NotificationModel = models.NotificationModel || Notification;
  if (!mongoose.isValidObjectId(requestId)) throw new HttpError(400, "INVALID_CORRECTION_REQUEST_ID", "Correction request ID is invalid.");
  if (!["Approved", "Rejected"].includes(status)) throw new HttpError(400, "INVALID_STATUS", "Choose Approved or Rejected.");
  const reviewReason = reason ? text(reason, "review reason", { max: 1000 }) : "";
  if (status === "Rejected" && !reviewReason) throw new HttpError(400, "REJECTION_REASON_REQUIRED", "A reason is required when rejecting a correction request.");
  const request = await RequestModel.findOneAndUpdate({ _id: requestId, status: "Pending" }, { $set: { status: "Reviewing", reviewedBy: admin._id, reviewerName: admin.name, reviewedAt: new Date() } }, { new: true, runValidators: true });
  if (!request) throw new HttpError(404, "PENDING_CORRECTION_NOT_FOUND", "The pending correction request could not be found.");
  let correctionApplied = false;
  try {
  if (status === "Approved") {
    let attendanceId = request.attendanceId;
    let seeded = false;
    if (!attendanceId) {
      if (!request.requestedValues.checkIn) throw new HttpError(409, "CHECK_IN_REQUIRED", "A request for a missing check-out needs an existing check-in record.");
      try {
        const attendance = await AttendanceModel.create({ employeeId: request.employeeId, workDate: request.workDate, status: "Absent", source: "admin_manual", absenceReason: "", checkInAt: null, checkInTime: "", checkOutAt: null, checkOutTime: "" });
        attendanceId = attendance._id; seeded = true;
      } catch (error) { if (error?.code === 11000) throw new HttpError(409, "ATTENDANCE_DATE_CONFLICT", "An attendance record already exists for this date."); throw error; }
    }
    try { await applyAttendanceCorrection({ attendanceId, input: { ...request.requestedValues, reason: `Approved employee correction request: ${request.reason}` }, admin, timeZone, models }); correctionApplied = true; }
    catch (error) { if (seeded) await AttendanceModel.deleteOne({ _id: attendanceId }); throw error; }
    request.attendanceId = attendanceId;
  }
  request.status = status;
  request.reviewReason = reviewReason;
  request.reviewedAt = new Date();
  await request.save();
  } catch (error) {
    if (!correctionApplied) {
      request.status = "Pending"; request.reviewedBy = null; request.reviewerName = ""; request.reviewedAt = null;
      await request.save().catch(() => {});
    }
    throw error;
  }
  await (models.audit || writeAudit)(admin._id, `attendance.correction_request.${status.toLowerCase()}`, "AttendanceCorrectionRequest", request._id, { workDate: request.workDate });
  await NotificationModel.create({ employeeId: request.employeeId, title: `Attendance correction ${status.toLowerCase()}`, body: status === "Rejected" ? `Your request for ${request.workDate} was rejected. Reason: ${reviewReason}` : `Your attendance correction request for ${request.workDate} was approved.`, kind: "attendance", relatedEntityId: request._id, relatedEntityType: "AttendanceCorrectionRequest", actionUrl: "/attendance", dedupeKey: `attendance-correction:${request._id}:${status.toLowerCase()}` });
  return request;
}

export async function listAttendanceCorrectionRequests(user, query = {}, RequestModel = AttendanceCorrectionRequest) {
  const filter = user.role === "staff" ? { employeeId: user._id } : query.status ? { status: query.status } : {};
  if (query.status && !["Pending", "Approved", "Rejected"].includes(query.status)) throw new HttpError(400, "INVALID_STATUS", "Correction request status is invalid.");
  const rows = await RequestModel.find(filter).sort({ createdAt: -1 }).lean();
  const ids = [...new Set(rows.map(row => String(row.employeeId)))];
  const employees = await Employee.find({ userId: { $in: ids } }).select("userId employeeId name department").lean();
  const byUser = new Map(employees.map(employee => [String(employee.userId), employee]));
  return rows.map(row => ({ ...row, id: String(row._id), employeeId: byUser.get(String(row.employeeId))?.employeeId || String(row.employeeId), employeeName: byUser.get(String(row.employeeId))?.name || "Staff member" }));
}
