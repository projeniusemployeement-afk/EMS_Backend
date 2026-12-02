import { Router } from "express";
import { getEmployeeProfilePhoto, listEmployees, updateEmployee } from "./employees.controller.js";
import { requireAuth, requirePermission, requireRoles } from "../../shared/middleware/authentication.js";

const router = Router();
router.use(requireAuth, requireRoles("admin", "super_admin"), requirePermission("employees"));
router.get("/", listEmployees);
router.get("/:id/photo", (request, response, next) => getEmployeeProfilePhoto(request.app.locals.photoStorage)(request, response, next));
router.patch("/:id", updateEmployee);
export default router;
