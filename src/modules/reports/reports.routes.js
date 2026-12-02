import { Router } from "express";
import { attendanceReport } from "./reports.controller.js";
import { requireAuth, requirePermission, requireRoles } from "../../shared/middleware/authentication.js";

const router = Router();
router.use(requireAuth, requireRoles("admin", "super_admin"), requirePermission("reports"));
router.get("/attendance", attendanceReport);
export default router;
