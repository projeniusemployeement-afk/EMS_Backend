import { Router } from "express";
import { cancelLeave, listLeaves, reviewCancellation, reviewLeave, submitLeave } from "./leaves.controller.js";
import { requireAuth, requirePermission, requireRoles } from "../../shared/middleware/authentication.js";

const router = Router();
router.use(requireAuth);
router.get("/", (request, response, next) => request.user.role === "staff" ? next() : requirePermission("leave")(request, response, next), listLeaves);
router.post("/", requireRoles("staff"), submitLeave);
router.patch("/:id/cancel", requireRoles("staff"), cancelLeave);
router.patch("/:id/review", requireRoles("admin", "super_admin"), requirePermission("leave"), reviewLeave);
router.patch("/:id/cancellation-review", requireRoles("admin", "super_admin"), requirePermission("leave"), reviewCancellation);
export default router;
