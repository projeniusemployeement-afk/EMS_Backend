import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { deleteAllNotifications as deleteAll, deleteNotification as deleteItem, deleteSelectedNotifications as deleteSelected, getNotifications, getUnreadNotificationCount, markAllNotificationsRead as markAll, markNotificationRead as markRead, markNotificationUnread as markUnread } from "./notifications.service.js";

export const listNotifications = asyncHandler(async (request, response) => response.json(await getNotifications(request.user._id, request.query)));
export const unreadNotificationCount = asyncHandler(async (request, response) => response.json({ data: await getUnreadNotificationCount(request.user._id) }));

export const markNotificationRead = asyncHandler(async (request, response) => response.json({ data: await markRead(request.user._id, request.params.id) }));
export const markNotificationUnread = asyncHandler(async (request, response) => response.json({ data: await markUnread(request.user._id, request.params.id) }));

export const markAllNotificationsRead = asyncHandler(async (request, response) => response.json({ data: await markAll(request.user._id) }));
export const deleteNotification = asyncHandler(async (request, response) => response.json({ data: await deleteItem(request.user._id, request.params.id) }));
export const deleteSelectedNotifications = asyncHandler(async (request, response) => response.json({ data: await deleteSelected(request.user._id, request.body?.ids) }));
export const deleteAllNotifications = asyncHandler(async (request, response) => response.json({ data: await deleteAll(request.user._id) }));
