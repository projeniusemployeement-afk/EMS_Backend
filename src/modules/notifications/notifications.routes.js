import { Router } from "express";
import { deleteAllNotifications, deleteNotification, listNotifications, markAllNotificationsRead, markNotificationRead, unreadNotificationCount } from "./notifications.controller.js";
import { requireAuth, requirePermission, requireRoles } from "../../shared/middleware/authentication.js";

const router = Router();
router.use(requireAuth);
router.get("/unread-count", requireRoles("staff", "admin", "super_admin"), (request, response, next) => request.user.role === "staff" ? unreadNotificationCount(request, response, next) : requirePermission("notifications")(request, response, () => unreadNotificationCount(request, response, next)));
router.use(requireRoles("staff", "admin", "super_admin"));
router.use((request, response, next) => request.user.role === "staff" ? next() : requirePermission("notifications")(request, response, next));
router.get("/", listNotifications);
router.patch("/read-all", markAllNotificationsRead);
router.delete("/", deleteAllNotifications);
router.patch("/:id/read", markNotificationRead);
router.delete("/:id", deleteNotification);
export default router;
