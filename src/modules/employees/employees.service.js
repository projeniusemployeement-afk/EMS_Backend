import User from "../users/users.model.js";
import Employee from "./employees.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { dateField, enumField, identifier, optionalString, text, validEmail } from "../../shared/utils/validators.js";
import { pagination } from "../../shared/utils/pagination.js";
import { writeAudit } from "../audit-logs/auditLogs.service.js";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";

function escapeRegex(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

export async function listEmployees(query) {
  const { page, limit, skip } = pagination(query);
  const filter = {};
  if (query.department) filter.department = text(query.department, "department", { max: 100 });
  if (query.status) filter.status = enumField(query.status, "status", ["Active", "On leave", "Inactive"]);
  if (query.q) {
    const search = new RegExp(escapeRegex(text(query.q, "search", { max: 80 })), "i");
    filter.$or = [{ name: search }, { employeeId: search }, { loginId: search }, { email: search }, { department: search }];
  }
  const eligibleUsers = await User.find({ role: "staff" }).select("_id").lean();
  filter.userId = { $in: eligibleUsers.map(item => item._id) };
  const [data, total] = await Promise.all([Employee.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(), Employee.countDocuments(filter)]);
  return { data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

export async function updateEmployee(user, employeeId, input = {}) {
  const employee = await Employee.findById(employeeId);
  if (!employee) throw new HttpError(404, "EMPLOYEE_NOT_FOUND", "Employee record not found.");
  const allowed = ["employeeId", "loginId", "name", "email", "department", "designation", "status", "joinedDate", "phone", "workLocation"];
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new HttpError(400, "INVALID_FIELD", "Protected or unknown employee fields cannot be changed.");
  if ("employeeId" in input && identifier(input.employeeId, "employee ID") !== employee.employeeId) throw new HttpError(400, "EMPLOYEE_ID_IMMUTABLE", "Employee IDs cannot be changed after assignment.");
  if ("loginId" in input) employee.loginId = identifier(input.loginId, "login ID");
  if ("name" in input) employee.name = text(input.name, "full name", { max: 120 });
  if ("email" in input) employee.email = input.email ? validEmail(input.email) : "";
  if ("department" in input) employee.department = text(input.department, "department", { max: 100 });
  if ("designation" in input) employee.designation = text(input.designation, "designation", { max: 120 });
  if ("status" in input) employee.status = enumField(input.status, "status", ["Active", "On leave", "Inactive"]);
  if ("joinedDate" in input) employee.joinedDate = input.joinedDate ? dateField(input.joinedDate, "joined date") : "";
  if ("phone" in input) { employee.phone = optionalString(input.phone, "phone", 10); if (employee.phone && !/^\d{10}$/.test(employee.phone)) throw new HttpError(400, "INVALID_PHONE", "Enter a valid 10-digit phone number or leave it blank."); }
  if ("workLocation" in input) employee.workLocation = optionalString(input.workLocation, "work location", 120);
  if (employee.isModified("loginId") && (await Employee.exists({ _id: { $ne: employee._id }, loginId: employee.loginId }) || await User.exists({ loginId: employee.loginId, _id: { $ne: employee.userId } }))) throw new HttpError(409, "DUPLICATE_LOGIN", "That login ID is already in use.");
  await employee.save();
  if (employee.userId) await User.updateOne({ _id: employee.userId }, { $set: { employeeId: employee.employeeId, loginId: employee.loginId, name: employee.name, email: employee.email, phone: employee.phone || "", workLocation: employee.workLocation || "", department: employee.department, designation: employee.designation, joinedDate: employee.joinedDate || "", status: employee.status === "Inactive" ? "inactive" : "active" } });
  await writeAudit(user._id, "employee.updated", "Employee", employee._id, { employeeId: employee.employeeId });
  if (employee.userId && ["name", "email", "department", "designation", "status"].some(key => key in input)) {
    const deactivated = input.status === "Inactive";
    await notifyAdmins({ kind: "employee", title: deactivated ? "Employee Account Deactivated" : "Employee Account Updated", body: deactivated ? `${employee.name}'s Staff Portal account was deactivated.` : `${employee.name}'s employee profile was updated.`, relatedEntityId: employee.userId, relatedEntityType: "User", actionUrl: "/employees", dedupeKey: `employee:${employee.userId}:${deactivated ? "deactivated" : "updated"}:${employee.updatedAt.getTime()}` });
  }
  return employee;
}
