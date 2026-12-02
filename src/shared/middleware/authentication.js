import User from "../../modules/users/users.model.js";
import { timingSafeEqual } from "node:crypto";
import { HttpError } from "../errors/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const requireAuth = asyncHandler(async (request, _response, next) => {
  if (!request.session?.userId) throw new HttpError(401, "AUTH_REQUIRED", "Sign in to continue.");
  const user = await User.findById(request.session.userId).select("-passwordHash").lean();
  if (!user || user.status !== "active") {
    request.session.destroy(() => {});
    throw new HttpError(401, "SESSION_INVALID", "Your session is no longer valid.");
  }
  if (request.session.sessionVersion !== user.sessionVersion) {
    request.session.destroy(() => {});
    throw new HttpError(401, "SESSION_REVOKED", "Your session has expired. Sign in again.");
  }
  request.user = user;
  next();
});

export function requireRoles(...roles) {
  return (request, _response, next) => {
    if (!request.user || !roles.includes(request.user.role)) return next(new HttpError(403, "FORBIDDEN", "You do not have access to this action."));
    next();
  };
}

export function requirePermission(permission) {
  return (request, _response, next) => {
    const grants = request.user?.permissions;
    const enabled = grants instanceof Map ? grants.get(permission) : grants?.[permission];
    if (request.user?.role === "super_admin" || request.user?.role === "admin" && enabled === true) return next();
    next(new HttpError(403, "FORBIDDEN", "This action is not included in your page permissions."));
  };
}

export function requireCsrf(request, _response, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return next();
  const expected = request.session?.csrfToken;
  const provided = request.get("x-csrf-token");
  if (!expected || !provided || expected.length !== provided.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(provided))) return next(new HttpError(403, "CSRF_INVALID", "Refresh the page and try the action again."));
  next();
}
