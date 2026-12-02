import { HttpError } from "../errors/AppError.js";
import { isDateKey, parseClock } from "./dateTime.js";

export function text(value, field, { min = 1, max = 200, optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === "")) return "";
  if (typeof value !== "string") throw new HttpError(400, "INVALID_FIELD", `${field} must be text.`);
  const clean = value.trim();
  if (clean.length < min || clean.length > max) throw new HttpError(400, "INVALID_FIELD", `${field} must contain ${min} to ${max} characters.`);
  return clean;
}

export function identifier(value, field) {
  return text(value, field, { max: 80 }).toLowerCase();
}

export function validEmail(value) {
  const email = text(value, "email", { max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "INVALID_EMAIL", "Enter a valid email address.");
  return email;
}

export const emailAddress = validEmail;

export function password(value) {
  if (typeof value !== "string" || value.length < 12 || value.length > 128 || !/[A-Za-z]/.test(value) || !/\d/.test(value)) throw new HttpError(400, "WEAK_PASSWORD", "Password must be 12 to 128 characters and include a letter and a number.");
  return value;
}

export function dateField(value, field) {
  if (!isDateKey(value)) throw new HttpError(400, "INVALID_DATE", `${field} must be a real YYYY-MM-DD date.`);
  return value;
}

export function clockField(value, field) {
  if (parseClock(value) === null) throw new HttpError(400, "INVALID_TIME", `${field} must be a valid local time.`);
  return value.trim();
}

export function enumField(value, field, allowed) {
  if (!allowed.includes(value)) throw new HttpError(400, "INVALID_FIELD", `${field} is invalid.`);
  return value;
}

export function optionalString(value, field, max = 2000) {
  return text(value, field, { min: 0, max, optional: true });
}

export function finiteNumber(value, field, { min = -Infinity, max = Infinity } = {}) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new HttpError(400, "INVALID_FIELD", `${field} is invalid.`);
  return number;
}

export function pagePermission(user, permission) {
  const grants = user.permissions;
  const enabled = grants instanceof Map ? grants.get(permission) : grants?.[permission];
  return user.role === "super_admin" || user.role === "admin" && enabled === true;
}
