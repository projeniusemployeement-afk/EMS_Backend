import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import User from "../users/users.model.js";
import Employee from "../employees/employees.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { portalAllowsRole, validateLogin } from "./auth.validation.js";
import { createAuthenticatedSession, createInitialSuperAdmin, getSetupStatus } from "./auth.service.js";
import { publicUser } from "../users/users.service.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";

const destroySession = promisify((session, callback) => session.destroy(callback));

export const csrfToken = (request, response) => {
  request.session.csrfToken ||= randomBytes(32).toString("hex");
  response.json({ data: { csrfToken: request.session.csrfToken } });
};

export const setupStatus = asyncHandler(async (_request, response) => response.json({ data: await getSetupStatus() }));

export const initialSuperAdmin = asyncHandler(async (request, response) => {
  const created = await createInitialSuperAdmin(request.body);
  const csrfToken = await createAuthenticatedSession(request, created.sessionUser);
  response.status(201).json({ data: { user: created.user, csrfToken } });
});

export const login = asyncHandler(async (request, response) => {
  const { loginId, password: inputPassword, portal } = validateLogin(request.body, request.portal);
  const escapedIdentity = loginId.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&");
  const user = await User.findOne({ $or: [{ employeeId: new RegExp(`^${escapedIdentity}$`, "i") }, { loginId }, { email: loginId }] }).select("+passwordHash");
  const matches = user ? await bcrypt.compare(inputPassword, user.passwordHash) : await bcrypt.compare(inputPassword, "$2b$12$C6UzMDM.H6dfI/f/IKcEe.5f7Q0bz9D0DJzQ0C7AKqLzvLQJYAj7K");
  const portalAllowed = user && portalAllowsRole(portal, user.role);
  if (!user || !matches || user.status !== "active" || !portalAllowed) throw new HttpError(401, "LOGIN_FAILED", "The login ID or password is incorrect.");
  user.lastLoginAt = new Date();
  await user.save();
  const csrfToken = await createAuthenticatedSession(request, user);
  if (portal === "staff") {
    const employee = await Employee.findOne({ userId: user._id }).lean();
    return response.json({ data: { user: publicUser(user), employee: employee || null, csrfToken, timeZone: request.app.locals.timeZone } });
  }
  response.json({ data: { user: publicUser(user), csrfToken } });
});

export const currentUser = asyncHandler(async (request, response) => {
  const employee = request.user.role === "staff" ? await Employee.findOne({ userId: request.user._id }).lean() : null;
  response.json({ data: { user: publicUser(request.user), employee, timeZone: request.app.locals.timeZone } });
});

export const logout = asyncHandler(async (request, response) => {
  if (request.user) await writeAudit(request.user._id, "auth.logout", "Session", request.sessionID);
  await destroySession(request.session);
  response.clearCookie(`projenius.${request.portal}.sid`, request.app.locals.cookieOptions);
  response.status(204).end();
});
