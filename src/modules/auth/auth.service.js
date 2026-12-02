import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import User from "../users/users.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { publicUser } from "../users/users.service.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import { validateInitialSuperAdmin } from "./auth.validation.js";

const regenerateSession = promisify((session, callback) => session.regenerate(callback));

export async function getSetupStatus(UserModel = User) {
  return { setupRequired: !(await UserModel.exists({ role: "super_admin" })) };
}

export async function createInitialSuperAdmin(input, {
  UserModel = User,
  hashPassword = value => bcrypt.hash(value, 12),
  audit = writeAudit,
  ensureIndexes = () => UserModel.init()
} = {}) {
  await ensureIndexes();
  if (await UserModel.exists({ role: "super_admin" })) throw new HttpError(409, "SETUP_CLOSED", "Initial Super Admin setup has already been completed.");
  const account = validateInitialSuperAdmin(input);
  try {
    const user = await UserModel.create({
      name: account.name,
      loginId: account.loginId,
      employeeId: account.employeeId,
      email: account.email,
      role: "super_admin",
      department: "Administration",
      designation: "System Administrator",
      status: "active",
      passwordHash: await hashPassword(account.password),
      permissions: {}
    });
    await audit(user._id, "auth.initial_super_admin_created", "User", user._id, { role: user.role });
    return { user: publicUser(user), sessionUser: { _id: user._id, sessionVersion: user.sessionVersion } };
  } catch (error) {
    const setupIndexConflict = error?.keyPattern?.role || error?.keyValue?.role === "super_admin" || error?.message?.includes("one_super_admin_only");
    if (error?.code === 11000 && setupIndexConflict) throw new HttpError(409, "SETUP_CLOSED", "Initial Super Admin setup has already been completed.");
    if (error?.code === 11000) throw new HttpError(409, "DUPLICATE_ACCOUNT_FIELD", "The login ID or employee ID is already in use.");
    throw error;
  }
}

export async function createAuthenticatedSession(request, user) {
  await regenerateSession(request.session);
  request.session.userId = String(user._id);
  request.session.sessionVersion = user.sessionVersion;
  request.session.csrfToken = randomBytes(32).toString("hex");
  await new Promise((resolve, reject) => request.session.save(error => error ? reject(error) : resolve()));
  return request.session.csrfToken;
}
