import { Router } from "express";
import { adminReports, createAdminSuggestion, myWorkReports, readOwnSuggestion, saveEveningUpdate, saveMorningUpdate, todayWorkReport } from "./workReports.controller.js";
import { requireAuth, requirePermission, requireRoles } from "../../shared/middleware/authentication.js";

const router = Router();
router.use(requireAuth);
router.get("/mine/today", requireRoles("staff"), todayWorkReport);
router.get("/mine", requireRoles("staff"), myWorkReports);
router.put("/mine/morning", requireRoles("staff"), saveMorningUpdate);
router.put("/mine/evening", requireRoles("staff"), saveEveningUpdate);
router.patch("/mine/suggestions/:suggestionId/read", requireRoles("staff"), readOwnSuggestion);
router.get("/admin", requireRoles("admin", "super_admin"), requirePermission("work-reports"), adminReports);
router.post("/admin/:employeeId/:workDate/suggestions", requireRoles("admin", "super_admin"), requirePermission("work-reports"), createAdminSuggestion);
export default router;
