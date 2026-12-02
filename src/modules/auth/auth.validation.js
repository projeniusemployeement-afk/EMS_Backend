import { HttpError } from "../../shared/errors/AppError.js";
import { identifier } from "../../shared/utils/validators.js";
import { validEmail, password, text } from "../../shared/utils/validators.js";

const initialSetupFields = new Set(["name", "loginId", "employeeId", "email", "password", "confirmPassword"]);

export function validateInitialSuperAdmin(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "INVALID_BODY", "Account details are invalid.");
  if (Object.keys(input).some(key => !initialSetupFields.has(key))) throw new HttpError(400, "INVALID_FIELD", "Initial setup accepts only the requested profile and password fields.");
  const name = text(input.name, "full name", { max: 120 });
  const loginId = identifier(input.identifier ?? input.loginId, "account ID");
  const employeeId = identifier(input.employeeId, "employee ID");
  const email = validEmail(input.email);
  const initialPassword = password(input.password);
  if (input.confirmPassword !== initialPassword) throw new HttpError(400, "PASSWORD_MISMATCH", "Passwords do not match.");
  return { name, loginId, employeeId, email, password: initialPassword };
}

export function validateLogin(input = {}, requestPortal) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new HttpError(400, "INVALID_BODY", "Sign-in details are invalid.");
  const rawIdentity = input.identifier ?? input.loginId;
  if (typeof rawIdentity !== "string" || !rawIdentity.trim() || rawIdentity.trim().length > 254) throw new HttpError(400, "INVALID_LOGIN_ID", "Enter your account ID or work email.");
  const loginId = rawIdentity.trim().toLowerCase();
  const password = input.password;
  if (typeof password !== "string" || !password.length || password.length > 128) throw new HttpError(400, "INVALID_PASSWORD", "Enter your password.");
  const portal = input.portal;
  if (!new Set(["admin", "staff"]).has(portal)) throw new HttpError(400, "INVALID_PORTAL", "Choose the correct portal.");
  if (portal !== requestPortal) throw new HttpError(400, "PORTAL_MISMATCH", "The sign-in destination does not match this request.");
  return { loginId, password, portal };
}

export function portalAllowsRole(portal, role) {
  if (portal === "staff") return role === "staff";
  if (portal === "admin") return role === "admin" || role === "super_admin";
  return false;
}
