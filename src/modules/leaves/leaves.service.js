import LeaveRequest from "./leaves.model.js";
import Employee from "../employees/employees.model.js";
import Notification from "../notifications/notifications.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { dateField, enumField, text } from "../../shared/utils/validators.js";
import { pagination } from "../../shared/utils/pagination.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import mongoose from "mongoose";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";
import User from "../users/users.model.js";

function dayCount(start, end) { return Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1; }

async function toDto(items) {
  const userIds = [...new Set(items.map(item => String(item.employeeId)))];
  const reviewerIds = [...new Set(items.map(item => item.reviewedBy && String(item.reviewedBy)).filter(Boolean))];
  const [employees, reviewers, reviewerUsers] = await Promise.all([
    Employee.find({ userId: { $in: userIds } }).select("userId employeeId name department").lean(),
    Employee.find({ userId: { $in: reviewerIds } }).select("userId name").lean(),
    User.find({ _id: { $in: reviewerIds } }).select("_id name").lean()
  ]);
  const index = new Map(employees.map(item => [String(item.userId), item]));
  const reviewerIndex = new Map([...reviewerUsers.map(item => [String(item._id), item.name]), ...reviewers.map(item => [String(item.userId), item.name])]);
  return items.map(item => ({ id: String(item._id), employeeId: index.get(String(item.employeeId))?.employeeId || "", employeeName: index.get(String(item.employeeId))?.name || "Staff member", department: index.get(String(item.employeeId))?.department || "", type: item.type, startDate: item.startDate, endDate: item.endDate, days: item.days, duration: item.duration || "Full Day", startTime: item.startTime || "", endTime: item.endTime || "", reason: item.reason, rejectionReason: item.rejectionReason || "", status: item.status, reviewedBy: item.reviewedBy ? reviewerIndex.get(String(item.reviewedBy)) || "Administrator" : "", reviewedAt: item.reviewedAt || null, cancelledBy: item.cancelledBy || null, cancelledAt: item.cancelledAt || null, cancellationStatus: item.cancellationStatus || "None", cancellationReason: item.cancellationReason || "", cancellationRejectionReason: item.cancellationRejectionReason || "", cancellationReviewedBy: item.cancellationReviewedBy ? reviewerIndex.get(String(item.cancellationReviewedBy)) || "Administrator" : "", cancellationReviewedAt: item.cancellationReviewedAt || null, submittedAt: item.createdAt || null }));
}

export async function getLeaves(user, query) {
  const { page, limit, skip } = pagination(query);
  const filter = user.role === "staff" ? { employeeId: user._id } : {};
  if (user.role !== "staff" && query.status) filter.status = enumField(query.status, "status", ["Pending", "Approved", "Rejected", "Cancelled"]);
  const [items, total] = await Promise.all([LeaveRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), LeaveRequest.countDocuments(filter)]);
  return { data: await toDto(items), pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

export async function submitLeave(user, input, { LeaveModel = LeaveRequest, audit = writeAudit, notify = notifyAdmins, dto = toDto } = {}) {
  const type = text(input.type, "leave type", { max: 60 });
  const startDate = dateField(input.startDate, "start date");
  const endDate = dateField(input.endDate, "end date");
  if (endDate < startDate) throw new HttpError(400, "INVALID_RANGE", "End date must not be before start date.");
  const duration = enumField(input.duration || "Full Day", "duration", ["Full Day", "First Half", "Second Half"]);
  const startTime = String(input.startTime || "").trim();
  const endTime = String(input.endTime || "").trim();
  if (type.toLowerCase() === "permission") {
    const validTime = value => /^(?:0?[1-9]|1[0-2]):[0-5]\d\s(?:AM|PM)$/.test(value);
    const toMinutes = value => { const [, hour, minute, period] = /^(\d{1,2}):([0-5]\d)\s(AM|PM)$/.exec(value) || []; return hour ? (Number(hour) % 12 + (period === "PM" ? 12 : 0)) * 60 + Number(minute) : -1; };
    if (startDate !== endDate) throw new HttpError(400, "INVALID_PERMISSION_RANGE", "Permission must be requested for a single date.");
    if (!validTime(startTime) || !validTime(endTime) || toMinutes(endTime) <= toMinutes(startTime)) throw new HttpError(400, "INVALID_PERMISSION_TIME", "Permission end time must be later than its start time.");
  } else if (startTime || endTime) throw new HttpError(400, "UNEXPECTED_PERMISSION_TIME", "Start and end times are only valid for permission requests.");
  if (duration !== "Full Day" && startDate !== endDate) throw new HttpError(400, "INVALID_HALF_DAY_RANGE", "Half-day leave must be requested for a single date.");
  const overlaps = await LeaveModel.find({ employeeId: user._id, status: { $in: ["Pending", "Approved"] }, startDate: { $lte: endDate }, endDate: { $gte: startDate } }).lean();
  const toMinutes = value => { const [, hour, minute, period] = /^(\d{1,2}):([0-5]\d)\s(AM|PM)$/.exec(String(value || "")) || []; return hour ? (Number(hour) % 12 + (period === "PM" ? 12 : 0)) * 60 + Number(minute) : -1; };
  for (const overlap of overlaps) {
    const sameDayPermissionWindows = type.toLowerCase() === "permission" && String(overlap.type).toLowerCase() === "permission" && startDate === endDate && overlap.startDate === startDate && overlap.endDate === endDate;
    if (sameDayPermissionWindows && toMinutes(startTime) >= toMinutes(overlap.endTime)) continue;
    if (sameDayPermissionWindows && toMinutes(endTime) <= toMinutes(overlap.startTime)) continue;
    const sameDayHalves = startDate === endDate && overlap.startDate === startDate && overlap.endDate === endDate && duration !== "Full Day" && (overlap.duration === "First Half" || overlap.duration === "Second Half") && duration !== overlap.duration;
    if (!sameDayHalves) throw new HttpError(409, "LEAVE_OVERLAP", `These dates overlap an existing ${overlap.status.toLowerCase()} leave request (${overlap.startDate} to ${overlap.endDate}).`);
  }
  const leave = await LeaveModel.create({ employeeId: user._id, type, startDate, endDate, duration, startTime, endTime, days: type.toLowerCase() === "permission" ? 1 : dayCount(startDate, endDate) * (duration === "Full Day" ? 1 : 0.5), reason: text(input.reason, "reason", { max: 2000 }), status: "Pending", createdAt: new Date() });
  await audit(user._id, "leave.submitted", "LeaveRequest", leave._id);
  const result = (await dto([leave]))[0];
  await notify({ kind: "leave", title: "New Leave Request", body: `${result.employeeName} submitted a ${type.toLowerCase()} leave request for ${startDate} to ${endDate}${startTime && endTime ? ` (${startTime}–${endTime})` : ""}.`, relatedEntityId: leave._id, relatedEntityType: "LeaveRequest", actionUrl: "/leave", dedupeKey: `leave:${leave._id}:submitted` });
  return result;
}

export async function reviewLeave(user, leaveId, input, { LeaveModel = LeaveRequest, NotificationModel = Notification, audit = writeAudit, dto = toDto } = {}) {
  const status = enumField(input.status, "status", ["Approved", "Rejected"]);
  const rejectionReason = status === "Rejected" ? text(input.reason, "rejection reason", { max: 1000 }) : "";
  if (!mongoose.isValidObjectId(leaveId)) throw new HttpError(400, "INVALID_LEAVE_ID", "Leave request ID is invalid.");
  const leave = await LeaveModel.findOneAndUpdate(
    { _id: leaveId, status: "Pending", employeeId: { $ne: user._id } },
    { $set: { status, reviewedBy: user._id, reviewedAt: new Date(), rejectionReason } },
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

export async function cancelLeave(user, leaveId, { reason, LeaveModel = LeaveRequest, audit = writeAudit, dto = toDto, notify = null } = {}) {
  if (user.role !== "staff") throw new HttpError(403, "ROLE_FORBIDDEN", "Only staff can cancel their own leave requests.");
  if (!mongoose.isValidObjectId(leaveId)) throw new HttpError(400, "INVALID_LEAVE_ID", "Leave request ID is invalid.");
  const cancelledAt = new Date();
  const cancelled = await LeaveModel.findOneAndUpdate({ _id: leaveId, employeeId: user._id, status: "Pending" }, { $set: { status: "Cancelled", cancelledBy: user._id, cancelledAt } }, { new: true, runValidators: true });
  if (cancelled) {
    await audit(user._id, "leave.cancelled", "LeaveRequest", cancelled._id, { status: "Cancelled", cancelledAt: cancelledAt.toISOString() });
    return (await dto([cancelled]))[0];
  }
  const existing = await LeaveModel.findOne({ _id: leaveId, employeeId: user._id }).lean();
  if (!existing) throw new HttpError(404, "LEAVE_NOT_FOUND", "Leave request not found.");
  if (existing.cancellationStatus === "Pending") throw new HttpError(409, "CANCELLATION_ALREADY_PENDING", "A cancellation request is already awaiting review.");
  if (existing.status !== "Approved") throw new HttpError(409, existing.status === "Cancelled" ? "LEAVE_ALREADY_CANCELLED" : "LEAVE_NOT_CANCELLABLE", existing.status === "Cancelled" ? "This leave request has already been cancelled." : "Only approved leave can be submitted for cancellation.");
  const cancellationReason = text(reason, "cancellation reason", { max: 1000 });
  const leave = await LeaveModel.findOneAndUpdate({ _id: leaveId, employeeId: user._id, status: "Approved", $or: [{ cancellationStatus: { $exists: false } }, { cancellationStatus: "None" }, { cancellationStatus: "Rejected" }] }, { $set: { cancellationStatus: "Pending", cancellationReason } }, { new: true, runValidators: true });
  if (!leave) {
    const existing = await LeaveModel.findOne({ _id: leaveId, employeeId: user._id }).lean();
    if (!existing) throw new HttpError(404, "LEAVE_NOT_FOUND", "Leave request not found.");
    throw new HttpError(409, existing.cancellationStatus === "Pending" ? "CANCELLATION_ALREADY_PENDING" : "LEAVE_NOT_CANCELLABLE", existing.cancellationStatus === "Pending" ? "A cancellation request is already awaiting review." : "Only approved leave can be submitted for cancellation.");
  }
  await audit(user._id, "leave.cancellation_requested", "LeaveRequest", leave._id);
  const cancelledDto = (await dto([leave]))[0];
  if (notify) await notify({ kind: "leave", title: "Leave Cancellation Requested", body: `${cancelledDto.employeeName} requested cancellation of approved ${leave.type.toLowerCase()} leave.`, relatedEntityId: leave._id, relatedEntityType: "LeaveRequest", actionUrl: "/leave", dedupeKey: `leave:${leave._id}:cancellation-requested` });
  else if (LeaveModel === LeaveRequest) await notifyAdmins({ kind: "leave", title: "Leave Cancellation Requested", body: `${cancelledDto.employeeName} requested cancellation of approved ${leave.type.toLowerCase()} leave.`, relatedEntityId: leave._id, relatedEntityType: "LeaveRequest", actionUrl: "/leave", dedupeKey: `leave:${leave._id}:cancellation-requested` });
  return cancelledDto;
}

export async function reviewCancellation(user, leaveId, input) {
  if (!mongoose.isValidObjectId(leaveId)) throw new HttpError(400, "INVALID_LEAVE_ID", "Leave request ID is invalid.");
  const status = enumField(input.status, "status", ["Approved", "Rejected"]);
  const rejectionReason = status === "Rejected" ? text(input.reason, "rejection reason", { max: 1000 }) : "";
  const leave = await LeaveRequest.findOneAndUpdate({ _id: leaveId, status: "Approved", cancellationStatus: "Pending" }, { $set: { cancellationStatus: status, cancellationReviewedBy: user._id, cancellationReviewedAt: new Date(), cancellationRejectionReason: rejectionReason, ...(status === "Approved" ? { status: "Cancelled", cancelledBy: user._id, cancelledAt: new Date() } : {}) } }, { new: true, runValidators: true });
  if (!leave) throw new HttpError(409, "CANCELLATION_NOT_PENDING", "This leave cancellation is no longer awaiting review.");
  await Notification.create({ employeeId: leave.employeeId, title: `Leave cancellation ${status.toLowerCase()}`, body: status === "Approved" ? "Your approved leave cancellation was accepted." : `Your leave cancellation was declined.${rejectionReason ? ` ${rejectionReason}` : ""}`, kind: "leave", relatedEntityId: leave._id, relatedEntityType: "LeaveRequest", actionUrl: "/leave-history", dedupeKey: `leave:${leave._id}:cancellation-${status.toLowerCase()}` });
  await writeAudit(user._id, "leave.cancellation_reviewed", "LeaveRequest", leave._id, { status });
  return (await toDto([leave]))[0];
}
