import { Router } from "express";
import { createEvent, deleteEvent, listEvents, updateEvent } from "./calendar.controller.js";
import { requireAuth, requirePermission, requireRoles } from "../../shared/middleware/authentication.js";

const router = Router();
router.use(requireAuth);
router.get("/", listEvents);
router.post("/", requireRoles("admin", "super_admin"), requirePermission("calendar"), createEvent);
router.patch("/:id", requireRoles("admin", "super_admin"), requirePermission("calendar"), updateEvent);
router.put("/:id", requireRoles("admin", "super_admin"), requirePermission("calendar"), updateEvent);
router.delete("/:id", requireRoles("admin", "super_admin"), requirePermission("calendar"), deleteEvent);
export default router;
