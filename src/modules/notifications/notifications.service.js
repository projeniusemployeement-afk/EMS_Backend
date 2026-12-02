import Notification from "./notifications.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { pagination } from "../../shared/utils/pagination.js";

export async function getNotifications(userId, query) {
  const { page, limit, skip } = pagination(query);
  const filter = { employeeId: userId };
  const kinds = new Set(["leave", "calendar", "attendance", "employee"]);
  if (query.kind && kinds.has(query.kind)) filter.kind = query.kind;
  if (query.unread === "true") filter.readAt = null;
  const [items, total] = await Promise.all([Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), Notification.countDocuments(filter)]);
  const unread = await Notification.countDocuments({ employeeId: userId, readAt: null });
  return { data: items.map(item => ({ id: String(item._id), title: item.title, body: item.body, kind: item.kind, relatedEntityId: item.relatedEntityId, relatedEntityType: item.relatedEntityType, actionUrl: item.actionUrl, workDate: item.workDate || "", read: Boolean(item.readAt), time: item.createdAt })), unread, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

export async function getUnreadNotificationCount(userId) {
  return { count: await Notification.countDocuments({ employeeId: userId, readAt: null }) };
}

export async function markNotificationRead(userId, notificationId) {
  const item = await Notification.findOneAndUpdate({ _id: notificationId, employeeId: userId }, { $set: { readAt: new Date() } }, { new: true });
  if (!item) throw new HttpError(404, "NOTIFICATION_NOT_FOUND", "Notification not found.");
  return { id: String(item._id), read: true };
}

export async function markAllNotificationsRead(userId) {
  const result = await Notification.updateMany({ employeeId: userId, readAt: null }, { $set: { readAt: new Date() } });
  return { updated: result.modifiedCount };
}

export async function deleteNotification(userId, notificationId) {
  if (!/^[\da-f]{24}$/i.test(String(notificationId))) throw new HttpError(400, "INVALID_NOTIFICATION_ID", "Notification ID is invalid.");
  const item = await Notification.findOneAndDelete({ _id: notificationId, employeeId: userId });
  if (!item) throw new HttpError(404, "NOTIFICATION_NOT_FOUND", "Notification not found.");
  return { id: String(item._id), deleted: true };
}

export async function deleteAllNotifications(userId) {
  const result = await Notification.deleteMany({ employeeId: userId });
  return { deleted: result.deletedCount || 0 };
}
