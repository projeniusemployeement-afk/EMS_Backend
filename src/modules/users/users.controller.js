import User from "./users.model.js";
import Employee from "../employees/employees.model.js";
import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { identifier, text, validEmail, enumField, dateField, optionalString, password } from "../../shared/utils/validators.js";
import { pagination } from "../../shared/utils/pagination.js";
import { changePermissions, changeUserStatus, createUser, publicUser, reserveAccountIdentity, resetPassword } from "./users.service.js";
import AuditLog from "../audit-logs/auditLogs.model.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import { validateAccountBody, validateEmployeeAccountBody, validatePasswordResetBody } from "./users.validation.js";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";
import { optimizeAttendancePhoto } from "../attendance/photoProcessor.js";
import { persistPhotoRecord } from "../attendance/photoStorage.js";
import bcrypt from "bcryptjs";

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

export const listEmployees = asyncHandler(async (request, response) => {
  const { page, limit, skip } = pagination(request.query);
  const eligibleUsers = await User.find({ role: "staff" }).select("_id").lean();
  const filter = { userId: { $in: eligibleUsers.map(item => item._id) } };
  if (request.query.department) filter.department = text(request.query.department, "department", { max: 100 });
  if (request.query.status) filter.status = enumField(request.query.status, "status", ["Active", "On leave", "Inactive"]);
  if (request.query.q) {
    const search = new RegExp(escapeRegex(text(request.query.q, "search", { max: 80 })), "i");
    filter.$or = [{ name: search }, { employeeId: search }, { loginId: search }, { email: search }, { department: search }];
  }
  const [items, total] = await Promise.all([Employee.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(), Employee.countDocuments(filter)]);
  response.json({ data: items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

export const updateEmployee = asyncHandler(async (request, response) => {
  const employee = await Employee.findById(request.params.id);
  if (!employee) throw new HttpError(404, "EMPLOYEE_NOT_FOUND", "Employee record not found.");
  const body = request.body || {};
  const allowed = ["employeeId", "loginId", "name", "email", "department", "designation", "status", "joinedDate", "phone", "workLocation"];
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new HttpError(400, "INVALID_FIELD", "Protected or unknown employee fields cannot be changed.");
  if ("employeeId" in body) employee.employeeId = identifier(body.employeeId, "employee ID");
  if ("loginId" in body) employee.loginId = identifier(body.loginId, "login ID");
  if ("name" in body) employee.name = text(body.name, "full name", { max: 120 });
  if ("email" in body) employee.email = body.email ? validEmail(body.email) : "";
  if ("department" in body) employee.department = text(body.department, "department", { max: 100 });
  if ("designation" in body) employee.designation = text(body.designation, "designation", { max: 120 });
  if ("status" in body) employee.status = enumField(body.status, "status", ["Active", "On leave", "Inactive"]);
  if ("joinedDate" in body) employee.joinedDate = body.joinedDate ? dateField(body.joinedDate, "joined date") : "";
  if ("phone" in body) {
    employee.phone = optionalString(body.phone, "phone", 10);
    if (employee.phone && !/^\d{10}$/.test(employee.phone)) throw new HttpError(400, "INVALID_PHONE", "Enter a valid 10-digit phone number or leave it blank.");
  }
  if ("workLocation" in body) employee.workLocation = optionalString(body.workLocation, "work location", 120);
  if (employee.isModified("loginId") && (await Employee.exists({ _id: { $ne: employee._id }, loginId: employee.loginId }) || await User.exists({ loginId: employee.loginId, _id: { $ne: employee.userId } }))) throw new HttpError(409, "DUPLICATE_LOGIN", "That login ID is already in use.");
  await employee.save();
  if (employee.userId) await User.updateOne({ _id: employee.userId }, { $set: { employeeId: employee.employeeId, loginId: employee.loginId, name: employee.name, email: employee.email, phone: employee.phone || "", workLocation: employee.workLocation || "", department: employee.department, designation: employee.designation, joinedDate: employee.joinedDate || "", status: employee.status === "Inactive" ? "inactive" : "active" } });
  await writeAudit(request.user._id, "employee.updated", "Employee", employee._id, { employeeId: employee.employeeId });
  response.json({ data: employee });
});

export const listAccounts = asyncHandler(async (request, response) => {
  const { page, limit, skip } = pagination(request.query);
  const canManageStaff = request.user.role === "admin" && request.user.permissions?.["user-access"] === true;
  const roleCriteria = [];
  if (canManageStaff) roleCriteria.push("staff");
  if (request.query.role) roleCriteria.push(enumField(request.query.role, "role", ["super_admin", "admin", "staff"]));
  if (request.query.portal) {
    if (!new Set(["staff", "admin"]).has(request.query.portal)) throw new HttpError(400, "INVALID_FIELD", "Choose a valid portal filter.");
    roleCriteria.push(request.query.portal === "staff" ? "staff" : { $in: ["admin", "super_admin"] });
  }
  const filter = {};
  if (roleCriteria.length) filter.$and = roleCriteria.map(role => ({ role }));
  if (request.query.status) filter.status = enumField(request.query.status, "status", ["active", "inactive"]);
  if (request.query.department) filter.department = text(request.query.department, "department", { max: 100 });
  if (request.query.q) {
    const search = new RegExp(escapeRegex(text(request.query.q, "search", { max: 80 })), "i");
    filter.$or = [{ name: search }, { email: search }, { employeeId: search }];
  }
  const [users, total, departmentRows] = await Promise.all([User.find(filter).sort({ name: 1 }).skip(skip).limit(limit), User.countDocuments(filter), User.distinct("department", roleCriteria.length ? { $or: roleCriteria.map(role => ({ role })) } : {})]);
  response.json({ data: users.map(publicUser), departments: departmentRows.filter(value => typeof value === "string" && value.trim()).sort((a, b) => a.localeCompare(b)), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

export const listAccountActivity = asyncHandler(async (request, response) => {
  const { page, limit, skip } = pagination(request.query);
  const filter = { resourceType: "User", action: { $in: ["user.created", "user.role_changed", "user.permissions_changed", "user.password_reset", "user.status_changed"] } };
  if (request.query.account) { const account = await User.findById(request.query.account).select("_id").lean(); if (!account) throw new HttpError(400, "INVALID_FIELD", "Choose a valid account."); filter.resourceId = String(account._id); }
  if (request.query.action) filter.action = enumField(request.query.action, "action", ["user.created", "user.role_changed", "user.permissions_changed", "user.password_reset", "user.status_changed"]);
  if (request.query.from || request.query.to) {
    filter.occurredAt = {};
    if (request.query.from) { if (!/^\d{4}-\d{2}-\d{2}$/.test(request.query.from)) throw new HttpError(400, "INVALID_DATE", "Enter a valid start date."); const from = new Date(`${request.query.from}T00:00:00.000Z`); if (Number.isNaN(+from)) throw new HttpError(400, "INVALID_DATE", "Enter a valid start date."); filter.occurredAt.$gte = from; }
    if (request.query.to) { if (!/^\d{4}-\d{2}-\d{2}$/.test(request.query.to)) throw new HttpError(400, "INVALID_DATE", "Enter a valid end date."); const to = new Date(`${request.query.to}T23:59:59.999Z`); if (Number.isNaN(+to)) throw new HttpError(400, "INVALID_DATE", "Enter a valid end date."); filter.occurredAt.$lte = to; }
    if (filter.occurredAt.$gte && filter.occurredAt.$lte && filter.occurredAt.$gte > filter.occurredAt.$lte) throw new HttpError(400, "INVALID_DATE_RANGE", "The start date must be on or before the end date.");
  }
  const [logs, total] = await Promise.all([AuditLog.find(filter).sort({ occurredAt: -1 }).skip(skip).limit(limit).populate("actorId", "name employeeId email").lean(), AuditLog.countDocuments(filter)]);
  response.json({ data: logs.map(log => ({ id: String(log._id), action: log.action, targetAccountId: log.resourceId, performedBy: log.actorId ? { name: log.actorId.name, employeeId: log.actorId.employeeId, email: log.actorId.email } : null, occurredAt: log.occurredAt, details: log.details })), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
});

export const createAccount = asyncHandler(async (request, response) => response.status(201).json({ data: await createUser(validateAccountBody(request.body), request.user) }));

export const createEmployeeAccount = asyncHandler(async (request, response) => {
  const body = validateEmployeeAccountBody(request.body);
  response.status(201).json({ data: await createUser(body, request.user) });
});

export const previewAccountIdentity = asyncHandler(async (request, response) => {
  const { role, name } = request.body || {};
  const allowed = request.user.role === "super_admin" || request.user.role === "admin" && request.user.permissions?.["user-access"] === true && role === "staff";
  if (!allowed) throw new HttpError(403, "ACCOUNT_CREATE_FORBIDDEN", "You do not have permission to reserve this account type.");
  response.json({ data: await reserveAccountIdentity(role, name) });
});

export const updateAccount = asyncHandler(async (request, response) => {
  const user = await User.findById(request.params.id);
  if (!user) throw new HttpError(404, "USER_NOT_FOUND", "Account not found.");
  if (user.role === "super_admin") throw new HttpError(400, "PROTECTED_ACCOUNT", "Super Admin account metadata cannot be edited here.");
  if (request.user.role === "admin" && (request.user.permissions?.["user-access"] !== true || user.role !== "staff")) throw new HttpError(403, "ACCOUNT_UPDATE_FORBIDDEN", "Admins with User Access permission may edit Staff accounts only.");
  const input = request.body || {};
  const allowed = ["name", "email", "department", "designation", "joinedDate", "phone", "workLocation", "role"];
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new HttpError(400, "INVALID_FIELD", "Unknown or protected account fields were submitted.");
  if ("name" in input) user.name = text(input.name, "full name", { max: 120 });
  if ("email" in input) user.email = validEmail(input.email);
  if ("department" in input) user.department = text(input.department, "department", { max: 100 });
  if ("designation" in input) user.designation = text(input.designation, "designation", { max: 120 });
  if ("joinedDate" in input) user.joinedDate = input.joinedDate ? dateField(input.joinedDate, "date of joining") : "";
  if ("phone" in input) { user.phone = optionalString(input.phone, "phone", 10); if (!/^\d{10}$/.test(user.phone)) throw new HttpError(400, "INVALID_PHONE", "Enter a valid 10-digit phone number."); }
  if ("workLocation" in input) user.workLocation = optionalString(input.workLocation, "work location", 120);
  const previousRole = user.role;
  if ("role" in input) {
    if (request.user.role !== "super_admin") throw new HttpError(403, "SUPER_ADMIN_REQUIRED", "Only the Super Admin can change account roles.");
    const nextRole = enumField(input.role, "role", ["admin", "staff"]);
    if (nextRole !== user.role) {
      user.role = nextRole;
      user.permissions = nextRole === "admin" ? user.permissions : {};
      user.sessionVersion += 1;
    }
  }
  const [emailInUse, previousEmployee] = await Promise.all([
    "email" in input ? User.exists({ _id: { $ne: user._id }, email: user.email }) : Promise.resolve(false),
    user.role === "staff" || previousRole === "staff" ? Employee.findOne({ userId: user._id }).lean() : Promise.resolve(null)
  ]);
  if (emailInUse) throw new HttpError(409, "EMAIL_IN_USE", "That work email is already assigned to another account.");
  if (user.role === "staff" || previousRole === "staff") {
    if (previousRole === "staff" && user.role !== "staff") {
      await Employee.deleteOne({ userId: user._id });
    } else {
    try {
      await Employee.findOneAndUpdate(
        { userId: user._id },
        { $set: { name: user.name, email: user.email, department: user.department, designation: user.designation, joinedDate: user.joinedDate || "", phone: user.phone || "", workLocation: user.workLocation || "", status: previousEmployee?.status === "On leave" ? "On leave" : user.status === "active" ? "Active" : "Inactive" }, $setOnInsert: { employeeId: user.employeeId, loginId: user.loginId, userId: user._id } },
        { upsert: true, new: true, runValidators: true }
      );
    } catch (error) {
      if (error?.code === 11000) throw new HttpError(409, "EMPLOYEE_SYNC_CONFLICT", "The linked employee profile could not be synchronized because an identifier is already assigned.");
      throw error;
    }
    }
  }
  try {
    await user.save();
  } catch (error) {
    if (previousRole === "staff" && user.role !== "staff" && previousEmployee) {
      try { await Employee.create(previousEmployee); } catch { throw new HttpError(500, "ACCOUNT_SYNC_ROLLBACK_FAILED", "The account update could not be committed cleanly. An administrator must review the linked employee record."); }
    }
    let rollbackFailed = false;
    if (user.role === "staff") {
      if (previousEmployee) {
        const restoreFields = Object.fromEntries(["name", "email", "department", "designation", "joinedDate", "phone", "workLocation", "status"].map(key => [key, previousEmployee[key]]));
        try { await Employee.updateOne({ userId: user._id }, { $set: restoreFields }); } catch { rollbackFailed = true; }
      } else {
        try { await Employee.deleteOne({ userId: user._id }); } catch { rollbackFailed = true; }
      }
    }
    if (rollbackFailed) throw new HttpError(500, "ACCOUNT_SYNC_ROLLBACK_FAILED", "The account update could not be committed cleanly. An administrator must review the linked employee record.");
    if (error?.code === 11000) throw new HttpError(409, "EMAIL_IN_USE", "That work email is already assigned to another account.");
    throw error;
  }
  await writeAudit(request.user._id, previousRole !== user.role ? "user.role_changed" : "user.updated", "User", user._id, previousRole !== user.role ? { previousRole, role: user.role } : { role: user.role, fields: Object.keys(input) });
  if (user.role === "staff" && ["name", "email", "department", "designation", "joinedDate"].some(key => key in input)) await notifyAdmins({ kind: "employee", title: "Employee Account Updated", body: `${user.name}'s Staff Portal account details were updated.`, relatedEntityId: user._id, relatedEntityType: "User", actionUrl: "/employees", dedupeKey: `employee:${user._id}:updated:${user.updatedAt.getTime()}` });
  response.json({ data: publicUser(user) });
});

export const updateAccountStatus = asyncHandler(async (request, response) => {
  const target = await User.findById(request.params.id);
  if (!target) throw new HttpError(404, "USER_NOT_FOUND", "Account not found.");
  response.json({ data: await changeUserStatus(target, request.body.status, request.user) });
});

export const updateAccountPermissions = asyncHandler(async (request, response) => {
  const target = await User.findById(request.params.id);
  if (!target) throw new HttpError(404, "USER_NOT_FOUND", "Account not found.");
  response.json({ data: await changePermissions(target, request.body, request.user) });
});

export const resetAccountPassword = asyncHandler(async (request, response) => {
  const target = await User.findById(request.params.id).select("+passwordHash");
  if (!target) throw new HttpError(404, "USER_NOT_FOUND", "Account not found.");
  await resetPassword(target, validatePasswordResetBody(request.body), request.user);
  response.status(204).end();
});

export const ownProfile = asyncHandler(async (request, response) => response.json({ data: { user: publicUser(request.user) } }));

export const changeOwnPassword = asyncHandler(async (request, response) => {
  if (request.user.role !== "super_admin") throw new HttpError(403, "ROLE_FORBIDDEN", "Only the Super Admin can change a password from My Profile.");
  const currentPassword = request.body?.currentPassword;
  const nextPassword = request.body?.newPassword;
  if (typeof currentPassword !== "string" || !currentPassword) throw new HttpError(400, "INVALID_FIELD", "Current password is required.");
  const validNextPassword = password(nextPassword);
  const user = await User.findById(request.user._id).select("+passwordHash");
  if (!await bcrypt.compare(currentPassword, user.passwordHash)) throw new HttpError(400, "CURRENT_PASSWORD_INVALID", "Current password is incorrect.");
  user.passwordHash = await bcrypt.hash(validNextPassword, 12);
  await user.save();
  await writeAudit(user._id, "profile.password_changed", "User", user._id);
  response.status(204).end();
});

export const getOwnProfilePhoto = storage => asyncHandler(async (request, response) => {
  if (!request.user.profilePhotoStorageKey) throw new HttpError(404, "PROFILE_PHOTO_NOT_FOUND", "No profile photo has been uploaded.");
  let image;
  try { image = await storage.get(request.user.profilePhotoStorageKey); }
  catch (error) {
    if (error?.code === "PHOTO_NOT_FOUND") throw new HttpError(404, "PROFILE_PHOTO_NOT_FOUND", "The stored profile photo is unavailable.");
    throw new HttpError(503, "PROFILE_PHOTO_UNAVAILABLE", "The profile photo is temporarily unavailable.");
  }
  response.set({ "Content-Type": "image/webp", "Content-Length": String(image.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline; filename=profile-photo.webp" }).send(image);
});

export const updateOwnProfilePhoto = storage => asyncHandler(async (request, response) => {
  if (!request.file?.buffer) throw new HttpError(400, "PHOTO_REQUIRED", "Choose an image file to upload.");
  const photo = await optimizeAttendancePhoto(request.file.buffer);
  let photoFileId;
  try { photoFileId = await storage.put(photo.buffer, photo.contentType); }
  catch { throw new HttpError(503, "PHOTO_STORAGE_UNAVAILABLE", "Profile photo storage is temporarily unavailable."); }
  let previousKey;
  const user = await persistPhotoRecord(storage, photoFileId, async () => {
    const storedUser = await User.findById(request.user._id);
    if (!storedUser) throw new HttpError(404, "USER_NOT_FOUND", "The user account could not be found.");
    previousKey = storedUser.profilePhotoStorageKey;
    storedUser.profilePhotoStorageKey = photoFileId;
    await storedUser.save();
    return storedUser;
  });
  if (previousKey) await storage.delete(previousKey).catch(() => {});
  response.json({ data: { photoUrl: "/api/users/me/photo", updatedAt: user.updatedAt } });
});

export const removeOwnProfilePhoto = storage => asyncHandler(async (request, response) => {
  const user = await User.findById(request.user._id);
  const previousKey = user.profilePhotoStorageKey;
  user.profilePhotoStorageKey = "";
  await user.save();
  if (previousKey) await storage.delete(previousKey).catch(() => {});
  response.status(204).end();
});

export const updateOwnProfile = asyncHandler(async (request, response) => {
  const input = request.body || {};
  if (Object.keys(input).some(key => !["name", "email", "department", "designation", "workLocation"].includes(key))) throw new HttpError(400, "INVALID_FIELD", "Role, permissions and account identifiers cannot be edited here.");
  const user = await User.findById(request.user._id);
  if ("name" in input) user.name = text(input.name, "full name", { max: 120 });
  if ("email" in input) user.email = validEmail(input.email);
  if ("department" in input) user.department = optionalString(input.department, "department", 100);
  if ("designation" in input) user.designation = optionalString(input.designation, "designation", 120);
  if ("workLocation" in input) user.workLocation = optionalString(input.workLocation, "work location", 120);
  await user.save();
  await Employee.updateOne({ userId: user._id }, { $set: { name: user.name, email: user.email, department: user.department, designation: user.designation, workLocation: user.workLocation || "" } });
  await writeAudit(user._id, "profile.updated", "User", user._id);
  response.json({ data: { user: publicUser(user) } });
});
