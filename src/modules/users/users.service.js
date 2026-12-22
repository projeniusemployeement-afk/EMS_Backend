import bcrypt from "bcryptjs";
import User from "./users.model.js";
import Employee from "../employees/employees.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { identifier, password, text, validEmail, enumField, dateField } from "../../shared/utils/validators.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";

const roles = ["admin", "staff"];
const accountStatus = ["active", "inactive"];
const pageIds = new Set(["dashboard", "employees", "attendance", "leave", "calendar", "notifications", "reports", "work-reports", "profile", "settings", "user-access", "support-requests"]);

import AccountCounter from "./usersCounter.model.js";
async function generateAccountId(role, UserModel, EmployeeModel, CounterModel = AccountCounter) {
  const prefix = role === "staff" ? "EMP" : "ADM";
  const pattern = new RegExp(`^${prefix}-?(\\d+)$`, "i");
  const [users, employees] = await Promise.all([
    UserModel.find({ employeeId: new RegExp(`^${prefix}-?\\d+$`, "i") }).select("employeeId").lean(),
    EmployeeModel.find({ employeeId: new RegExp(`^${prefix}-?\\d+$`, "i") }).select("employeeId").lean()
  ]);
  const maximum = [...users, ...employees].reduce((n, item) => Math.max(n, Number(item.employeeId.match(pattern)?.[1]) || 0), 0);
  try { await CounterModel.updateOne({ _id: prefix }, { $max: { sequence: maximum } }, { upsert: true }); }
  catch (error) { if (error?.code !== 11000) throw error; }
  for (;;) {
    const counter = await CounterModel.findOneAndUpdate({ _id: prefix }, { $inc: { sequence: 1 } }, { upsert: true, new: true });
    const candidate = `${prefix}${String(counter.sequence).padStart(3, "0")}`;
    const re = new RegExp(`^${candidate}$`, "i");
    const legacyLogin = candidate.toLowerCase();
    if (!(await UserModel.exists({ employeeId: re })) && !(await EmployeeModel.exists({ employeeId: re })) && !(await UserModel.exists({ loginId: legacyLogin }))) return candidate;
  }
}
export function makeWorkEmail(name, id) {
  const normalizedName = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const first = normalizedName.trim().split(/\s+/)[0].replace(/[^a-z0-9]/g, "");
  if (!first) throw new HttpError(400, "INVALID_NAME", "Enter a name that can be used to generate the work email.");
  return `${first}${id.toLowerCase().replace(/-/g, "")}@projenius.in`;
}

export async function reserveAccountIdentity(role, name, { UserModel = User, EmployeeModel = Employee, CounterModel = AccountCounter } = {}) {
  const normalizedRole = enumField(role, "role", roles);
  const normalizedName = text(name, "full name", { max: 120 });
  const employeeId = await generateAccountId(normalizedRole, UserModel, EmployeeModel, CounterModel);
  const email = makeWorkEmail(normalizedName, employeeId);
  if (await UserModel.exists({ email }) || EmployeeModel !== Employee && await EmployeeModel.exists({ email })) {
    throw new HttpError(409, "WORK_EMAIL_IN_USE", "The generated work email is already assigned. Try again to reserve a new account ID.");
  }
  return { employeeId, email };
}

export function publicUser(user) {
  if (!user) return null;
  const plain = user.toObject ? user.toObject() : user;
  const permissions = plain.permissions instanceof Map ? Object.fromEntries(plain.permissions) : plain.permissions || {};
  const { passwordHash: _passwordHash, sessionVersion: _sessionVersion, profilePhotoStorageKey: _profilePhotoStorageKey, __v: _version, ...safe } = plain;
  return { ...safe, permissions, portal: safe.role === "staff" ? "staff-portal" : "admin-portal" };
}

export async function createUser(input, actor, { UserModel = User, EmployeeModel = Employee, CounterModel = AccountCounter, audit = writeAudit, hashPassword = value => bcrypt.hash(value, 12), notify = null } = {}) {
  const role = enumField(input.role, "role", roles);
  const canCreate = actor.role === "super_admin" || actor.role === "admin" && actor.permissions?.["user-access"] === true && role === "staff";
  if (!canCreate) throw new HttpError(403, "ACCOUNT_CREATE_FORBIDDEN", "Only Super Admins can create Admin accounts; an Admin with User access permission can create Staff accounts.");
  if (role === "staff" && (typeof input.joinedDate !== "string" || !input.joinedDate.trim())) throw new HttpError(400, "REQUIRED_FIELD", "Date of joining is required for Staff accounts.");
  const joinedDate = input.joinedDate ? dateField(input.joinedDate, "date of joining") : "";
  const passwordValue = password(input.password);
  const name = text(input.name, "full name", { max: 120 });
  const identity = input.reservation?.employeeId && input.reservation?.email
    ? { employeeId: identifier(input.reservation.employeeId, "reserved account ID").toUpperCase(), email: validEmail(input.reservation.email) }
    : await reserveAccountIdentity(role, name, { UserModel, EmployeeModel, CounterModel });
  const employeeId = identity.employeeId;
  const email = makeWorkEmail(name, employeeId);
  if (email !== identity.email) throw new HttpError(409, "IDENTITY_RESERVATION_STALE", "The name or role changed after the account ID was reserved. Review the generated details and try again.");
  const [employeeIdExists, emailExists] = await Promise.all([
    UserModel.exists({ employeeId: new RegExp(`^${employeeId}$`, "i") }),
    UserModel.exists({ email })
  ]);
  if (employeeIdExists || emailExists) throw new HttpError(409, "IDENTITY_RESERVATION_STALE", "This account ID reservation is no longer available. Review the generated details and try again.");
  const loginId = employeeId.toLowerCase(); // compatibility alias for legacy database index and clients
  const permissions = role === "admin" ? normalizePermissions(input.permissions) : {};
  let user;
  try {
    user = await UserModel.create({
    name, loginId, employeeId, email, phone: input.phone || "", workLocation: input.workLocation?.trim() || "",
    role, department: text(input.department, "department", { max: 100 }),
    designation: text(input.designation, "designation", { max: 120 }), joinedDate,
    status: enumField(input.status || "active", "status", accountStatus),
    passwordHash: await hashPassword(passwordValue), permissions
    });
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, "ACCOUNT_IDENTIFIER_IN_USE", "The generated account ID or work email is already in use.");
    throw error;
  }
  if (role === "staff") {
    try {
      await EmployeeModel.create({ employeeId, loginId, userId: user._id, name: user.name, email: user.email, department: user.department, designation: user.designation, joinedDate, phone: user.phone, workLocation: user.workLocation || "", status: user.status === "active" ? "Active" : "Inactive" });
    } catch (error) {
      await UserModel.deleteOne({ _id: user._id });
      if (error?.code === 11000) throw new HttpError(409, "ACCOUNT_IDENTIFIER_IN_USE", "The generated account ID or work email is already in use.");
      throw error;
    }
  }
  try { await audit(actor._id, "user.created", "User", user._id, { role, loginId, name: user.name, employeeId: user.employeeId }); }
  catch (error) {
    if (role === "staff") await EmployeeModel.deleteOne({ userId: user._id }).catch(() => {});
    await UserModel.deleteOne({ _id: user._id }).catch(() => {});
    throw error;
  }
  if (role === "staff") {
    const notification = { kind: "employee", title: "New Employee Added", body: `${user.name} was added to ${user.department}.`, relatedEntityId: user._id, relatedEntityType: "User", actionUrl: "/employees", dedupeKey: `employee:${user._id}:created` };
    if (notify) await notify(notification);
    else if (UserModel === User) await notifyAdmins(notification);
  }
  return publicUser(user);
}

export function normalizePermissions(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "INVALID_PERMISSIONS", "Permissions must be an object.");
  const entries = Object.entries(value);
  if (entries.some(([key, enabled]) => !pageIds.has(key) || typeof enabled !== "boolean")) throw new HttpError(400, "INVALID_PERMISSIONS", "Choose valid Admin page permissions.");
  return Object.fromEntries(entries);
}

const defaultStatusEmployeeUpdate = (userId, nextStatus) => Employee.updateOne({ userId }, { $set: { status: nextStatus } });
export async function changeUserStatus(target, status, actor, { audit = writeAudit, updateEmployee = defaultStatusEmployeeUpdate } = {}) {
  if (actor.role !== "super_admin") throw new HttpError(403, "SUPER_ADMIN_REQUIRED", "Only the Super Admin can change account status.");
  if (target.role === "super_admin") throw new HttpError(400, "PROTECTED_ACCOUNT", "The Super Admin account cannot be deactivated here.");
  const previousStatus = target.status;
  target.status = enumField(status, "status", accountStatus);
  if (previousStatus === target.status) return publicUser(target);
  if (target.status === "inactive") target.sessionVersion += 1;
  await target.save();
  if (target.role === "staff") await updateEmployee(target._id, target.status === "active" ? "Active" : "Inactive");
  try { await audit(actor._id, "user.status_changed", "User", target._id, { previousStatus, status: target.status, transition: target.status === "inactive" ? "deactivated" : "reactivated" }); }
  catch (error) {
    target.status = previousStatus;
    target.sessionVersion = Math.max(0, target.sessionVersion - (previousStatus === "active" ? 1 : 0));
    await target.save();
    if (target.role === "staff") await updateEmployee(target._id, previousStatus === "active" ? "Active" : "Inactive");
    throw error;
  }
  if (target.role === "staff" && target.status === "inactive" && updateEmployee === defaultStatusEmployeeUpdate) await notifyAdmins({ kind: "employee", title: "Employee Account Deactivated", body: `${target.name}'s Staff Portal account was deactivated.`, relatedEntityId: target._id, relatedEntityType: "User", actionUrl: "/employees", dedupeKey: `employee:${target._id}:deactivated:${target.updatedAt?.getTime?.() || Date.now()}` });
  return publicUser(target);
}

export async function changePermissions(target, input, actor, audit = writeAudit) {
  if (actor.role !== "super_admin") throw new HttpError(403, "SUPER_ADMIN_REQUIRED", "Only the Super Admin can change page permissions.");
  if (target.role !== "admin") throw new HttpError(400, "NOT_REGULAR_ADMIN", "Page permissions apply to regular admins only.");
  const currentPermissions = target.permissions?.toObject?.() || target.permissions || {};
  const previousPermissions = currentPermissions instanceof Map ? Object.fromEntries(currentPermissions) : { ...currentPermissions };
  const nextPermissions = normalizePermissions(input.permissions);
  if (JSON.stringify(previousPermissions) === JSON.stringify(nextPermissions)) return publicUser(target);
  target.permissions = nextPermissions;
  await target.save();
  try { await audit(actor._id, "user.permissions_changed", "User", target._id, { previousPermissions, permissions: nextPermissions }); }
  catch (error) { target.permissions = previousPermissions; await target.save(); throw error; }
  return publicUser(target);
}

export async function resetPassword(target, input, actor) {
  if (actor.role !== "super_admin") throw new HttpError(403, "SUPER_ADMIN_REQUIRED", "Only the Super Admin can reset account passwords.");
  if (target.role === "super_admin" && String(target._id) !== String(actor._id)) throw new HttpError(403, "PROTECTED_ACCOUNT", "Another Super Admin cannot reset this account here.");
  const nextPassword = password(input.password);
  if (nextPassword !== input.confirmPassword) throw new HttpError(400, "PASSWORD_MISMATCH", "Passwords do not match.");
  target.passwordHash = await bcrypt.hash(nextPassword, 12);
  target.sessionVersion += 1;
  await target.save();
  try { await writeAudit(actor._id, "user.password_reset", "User", target._id); }
  catch (error) { target.sessionVersion = Math.max(0, target.sessionVersion - 1); await target.save(); throw error; }
}
