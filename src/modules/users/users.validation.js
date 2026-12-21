import { HttpError } from "../../shared/errors/AppError.js";
import { dateField } from "../../shared/utils/validators.js";

const accountFields = new Set(["name", "role", "department", "designation", "joinedDate", "phone", "workLocation", "status", "permissions", "password", "reservation"]);
const permissionIds = new Set(["dashboard", "employees", "attendance", "leave", "calendar", "notifications", "reports", "work-reports", "profile", "settings", "user-access", "support-requests"]);
const passwordIsStrong = value => typeof value === "string" && value.length >= 12 && value.length <= 128 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9]/.test(value);

export function validateAccountBody(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "INVALID_BODY", "Account details must be an object.");
  if (Object.keys(body).some(key => !accountFields.has(key))) throw new HttpError(400, "INVALID_FIELD", "Unknown or protected account fields were submitted.");
  for (const field of ["name", "role", "password", "department", "designation", "phone"]) {
    if (typeof body[field] !== "string" || !body[field].trim()) throw new HttpError(400, "REQUIRED_FIELD", `${field} is required.`);
  }
  if (!new Set(["admin", "staff"]).has(body.role)) throw new HttpError(400, "INVALID_ROLE", "Only Admin and Staff accounts can be created here.");
  if (body.role === "staff" && (typeof body.joinedDate !== "string" || !body.joinedDate.trim())) throw new HttpError(400, "REQUIRED_FIELD", "Date of joining is required for Staff accounts.");
  if (body.joinedDate !== undefined && body.joinedDate !== "") dateField(body.joinedDate, "date of joining");
  if (typeof body.phone !== "string" || !/^\d{10}$/.test(body.phone.trim())) throw new HttpError(400, "INVALID_PHONE", "Enter a valid 10-digit phone number.");
  if (body.workLocation !== undefined && (typeof body.workLocation !== "string" || body.workLocation.trim().length > 120)) throw new HttpError(400, "INVALID_FIELD", "Work location must be 120 characters or fewer.");
  if (body.reservation !== undefined && (!body.reservation || typeof body.reservation !== "object" || Array.isArray(body.reservation) || Object.keys(body.reservation).some(key => !["employeeId", "email"].includes(key)) || typeof body.reservation.employeeId !== "string" || typeof body.reservation.email !== "string")) throw new HttpError(400, "INVALID_RESERVATION", "The generated account identity is invalid. Refresh the form and try again.");
  if (typeof body.password !== "string" || body.password.length < 12 || body.password.length > 128 || !/[a-z]/.test(body.password) || !/[A-Z]/.test(body.password) || !/\d/.test(body.password) || !/[^A-Za-z0-9]/.test(body.password)) throw new HttpError(400, "WEAK_PASSWORD", "Password must be 12 to 128 characters and include lowercase, uppercase, number and symbol characters.");
  if (body.status !== undefined && !new Set(["active", "inactive"]).has(body.status)) throw new HttpError(400, "INVALID_STATUS", "Account status must be active or inactive.");
  if (body.permissions !== undefined && (!body.permissions || typeof body.permissions !== "object" || Array.isArray(body.permissions) || Object.entries(body.permissions).some(([key, enabled]) => !permissionIds.has(key) || typeof enabled !== "boolean"))) throw new HttpError(400, "INVALID_PERMISSIONS", "Choose valid Admin page permissions.");
  if (body.role === "staff" && Object.values(body.permissions || {}).some(Boolean)) throw new HttpError(400, "INVALID_PERMISSIONS", "Staff accounts cannot receive Admin page permissions.");
  return body;
}

export function validateEmployeeAccountBody(body = {}) {
  if (body?.role && body.role !== "staff") throw new HttpError(400, "INVALID_ROLE", "Employee creation only supports Staff accounts.");
  return validateAccountBody({ ...body, role: "staff", permissions: {} });
}

export function validatePasswordResetBody(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "INVALID_BODY", "Password details must be an object.");
  if (Object.keys(body).some(key => !["password", "confirmPassword"].includes(key))) throw new HttpError(400, "INVALID_FIELD", "Only a new password and its confirmation may be submitted.");
  if (!passwordIsStrong(body.password)) throw new HttpError(400, "WEAK_PASSWORD", "Password must be 12 to 128 characters and include lowercase, uppercase, number and symbol characters.");
  if (body.password !== body.confirmPassword) throw new HttpError(400, "PASSWORD_MISMATCH", "Passwords do not match.");
  return body;
}
