import { Router } from "express";
import { getSettings, updateSettings } from "./settings.controller.js";
import { requireAuth, requirePermission, requireRoles } from "../../shared/middleware/authentication.js";

const router = Router();
router.use(requireAuth);
router.get("/", requireRoles("staff", "admin", "super_admin"), (request, response, next) => {
  if (request.user.role === "staff") return getSettings(request, response, next);
  return requirePermission("settings")(request, response, next);
}, (request, response, next) => getSettings(request, response, next));
router.patch("/", requireRoles("admin", "super_admin"), requirePermission("settings"), updateSettings);
export default router;
