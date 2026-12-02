import LeaveRequest from "./leaves.model.js";
import Employee from "../employees/employees.model.js";
import Notification from "../notifications/notifications.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { dateField, enumField, text } from "../../shared/utils/validators.js";
import { pagination } from "../../shared/utils/pagination.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import mongoose from "mongoose";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";

function dayCount(start, end) { return Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1; }

async function toDto(items) {
  const userIds = [...new Set(items.map(item => String(item.employeeId)))];
  const employees = await Employee.find({ userId: { $in: userIds } }).select("userId employeeId name department").lean();
  const index = new Map(employees.map(item => [String(item.userId), item]));
  return items.map(item => ({ id: String(item._id), employeeId: index.get(String(item.employeeId))?.employeeId || "", employeeName: index.get(String(item.employeeId))?.name || "Staff member", type: item.type, startDate: item.startDate, endDate: item.endDate, days: item.days, reason: item.reason, status: item.status, reviewedBy: item.reviewedBy || null, reviewedAt: item.reviewedAt || null, cancelledBy: item.cancelledBy || null, cancelledAt: item.cancelledAt || null, submittedAt: item.createdAt }));
}

export async function getLeaves(user, query) {
  const { page, limit, skip } = pagination(query);
  const filter = user.role === "staff" ? { employeeId: user._id } : {};
  if (user.role !== "staff" && query.status) filter.status = enumField(query.status, "status", ["Pending", "Approved", "Rejected", "Cancelled"]);
  const [items, total] = await Promise.all([LeaveRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), LeaveRequest.countDocuments(filter)]);
  return { data: await toDto(items), pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

export async function submitLeave(user, input) {
  const type = text(input.type, "leave type", { max: 60 });
  const startDate = dateField(input.startDate, "start date");
  const endDate = dateField(input.endDate, "end date");
  if (endDate < startDate) throw new HttpError(400, "INVALID_RANGE", "End date must not be before start date.");
  const leave = await LeaveRequest.create({ employeeId: user._id, type, startDate, endDate, days: dayCount(startDate, endDate), reason: text(input.reason, "reason", { max: 2000 }), status: "Pending" });
  await writeAudit(user._id, "leave.submitted", "LeaveRequest", leave._id);
  await notifyAdmins({ kind: "leave", title: "New Leave Request", body: `${(await toDto([leave]))[0].employeeName} submitted a ${type.toLowerCase()} leave request for ${startDate} to ${endDate}.`, relatedEntityId: leave._id, relatedEntityType: "LeaveRequest", actionUrl: "/leave", dedupeKey: `leave:${leave._id}:submitted` });
  return (await toDto([leave]))[0];
}

export async function reviewLeave(user, leaveId, input, { LeaveModel = LeaveRequest, NotificationModel = Notification, audit = writeAudit, dto = toDto } = {}) {
  const status = enumField(input.status, "status", ["Approved", "Rejected"]);
  if (!mongoose.isValidObjectId(leaveId)) throw new HttpError(400, "INVALID_LEAVE_ID", "Leave request ID is invalid.");
  const leave = await LeaveModel.findOneAndUpdate(
    { _id: leaveId, status: "Pending", employeeId: { $ne: user._id } },
    { $set: { status, reviewedBy: user._id, reviewedAt: new Date() } },
    { new: true, runValidators: true }
  );
  if (!leave) {
    const existing = await LeaveModel.findById(leaveId).lean();
    if (!existing) throw new HttpError(404, "LEAVE_NOT_FOUND", "Leave request not found.");
    if (String(existing.employeeId) === String(user._id)) throw new HttpError(403, "SELF_REVIEW_FORBIDDEN", "You cannot review your own leave request.");
    throw new HttpError(409, existing.status === "Cancelled" ? "LEAVE_CANCELLED" : "LEAVE_ALREADY_REVIEWED", existing.status === "Cancelled" ? "This leave request was cancelled and cannot be reviewed." : "This leave request has already been reviewed.");
  }
  await NotificationModel.create({ employeeId: leave.employeeId, title: `Leave request ${status.toLowerCase()}`, body: `Your ${leave.type.toLowerCase()} request was ${status.toLowerCase()}.`, kind: "leave" });
  await audit(user._id, "leave.reviewed", "LeaveRequest", leave._id, { status });
  return (await dto([leave]))[0];
}

export async function cancelLeave(user, leaveId, { LeaveModel = LeaveRequest, audit = writeAudit, dto = toDto, notify = null } = {}) {
  if (user.role !== "staff") throw new HttpError(403, "ROLE_FORBIDDEN", "Only staff can cancel their own leave requests.");
  if (!mongoose.isValidObjectId(leaveId)) throw new HttpError(400, "INVALID_LEAVE_ID", "Leave request ID is invalid.");
  const cancelledAt = new Date();
  const leave = await LeaveModel.findOneAndUpdate(
    { _id: leaveId, employeeId: user._id, status: "Pending" },
    { $set: { status: "Cancelled", cancelledBy: user._id, cancelledAt } },
    { new: true, runValidators: true }
  );
  if (!leave) {
    const existing = await LeaveModel.findOne({ _id: leaveId, employeeId: user._id }).lean();
    if (!existing) throw new HttpError(404, "LEAVE_NOT_FOUND", "Leave request not found.");
    throw new HttpError(409, existing.status === "Cancelled" ? "LEAVE_ALREADY_CANCELLED" : "LEAVE_NOT_CANCELLABLE", existing.status === "Cancelled" ? "This leave request has already been cancelled." : "Only pending leave requests can be cancelled.");
  }
  await audit(user._id, "leave.cancelled", "LeaveRequest", leave._id, { status: "Cancelled", cancelledAt: cancelledAt.toISOString() });
  const cancelledDto = (await dto([leave]))[0];
  if (notify) await notify({ kind: "leave", title: "Leave Request Cancelled", body: `${cancelledDto.employeeName} cancelled their pending ${leave.type.toLowerCase()} leave request.`, relatedEntityId: leave._id, relatedEntityType: "LeaveRequest", actionUrl: "/leave", dedupeKey: `leave:${leave._id}:cancelled` });
  else if (LeaveModel === LeaveRequest) await notifyAdmins({ kind: "leave", title: "Leave Request Cancelled", body: `${cancelledDto.employeeName} cancelled their pending ${leave.type.toLowerCase()} leave request.`, relatedEntityId: leave._id, relatedEntityType: "LeaveRequest", actionUrl: "/leave", dedupeKey: `leave:${leave._id}:cancelled` });
  return cancelledDto;
}
