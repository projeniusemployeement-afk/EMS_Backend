import { Router } from "express";
import { dashboardOverview } from "./dashboard.controller.js";
import { requireAuth, requirePermission, requireRoles } from "../../shared/middleware/authentication.js";

const router = Router();
router.use(requireAuth, requireRoles("admin", "super_admin"), requirePermission("dashboard"));
router.get("/overview", (request, response, next) => dashboardOverview(request.app.locals.timeZone)(request, response, next));
export default router;
