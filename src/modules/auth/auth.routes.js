import { Router } from "express";
import { csrfToken, currentUser, initialSuperAdmin, login, logout, setupStatus } from "./auth.controller.js";
import { requireAuth } from "../../shared/middleware/authentication.js";
import { loginRateLimiter } from "../../shared/middleware/rateLimiter.js";

const router = Router();
router.get("/csrf", csrfToken);
router.get("/setup-status", setupStatus);
router.post("/initial-super-admin", loginRateLimiter, initialSuperAdmin);
router.post("/login", loginRateLimiter, login);
router.get("/me", requireAuth, currentUser);
router.post("/logout", requireAuth, logout);
export default router;
