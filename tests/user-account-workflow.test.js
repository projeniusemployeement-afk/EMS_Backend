import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { createUser, reserveAccountIdentity } from "../src/modules/users/users.service.js";
import { validateAccountBody, validateEmployeeAccountBody, validatePasswordResetBody } from "../src/modules/users/users.validation.js";
import { portalAllowsRole } from "../src/modules/auth/auth.validation.js";

function fakeModels() {
  const users = [];
  const employees = [];
  const counters = new Map();
  const UserModel = {
    find(filter = {}) { return { select() { return this; }, lean: async () => users.filter(user => filter.employeeId?.test(user.employeeId || "")) }; },
    async exists(filter) { const conditions = filter.$or || Object.entries(filter).map(([key, value]) => ({ [key]: value })); return users.some(user => conditions.some(condition => { const [key, value] = Object.entries(condition)[0]; return value instanceof RegExp ? value.test(user[key] || "") : user[key] === value; })); },
    async create(input) {
      if (users.some(user => user.loginId === input.loginId || user.employeeId === input.employeeId)) throw Object.assign(new Error("duplicate"), { code: 11000 });
      const user = { _id: `user-${users.length + 1}`, sessionVersion: 0, ...input };
      users.push(user);
      return user;
    },
    async deleteOne({ _id }) { const at = users.findIndex(user => user._id === _id); if (at >= 0) users.splice(at, 1); }
  };
  const EmployeeModel = {
    find(filter = {}) { return { select() { return this; }, lean: async () => employees.filter(employee => filter.employeeId?.test(employee.employeeId || "")) }; },
    async exists(filter) { const conditions = filter.$or || Object.entries(filter).map(([key, value]) => ({ [key]: value })); return employees.some(employee => conditions.some(condition => { const [key, value] = Object.entries(condition)[0]; return value instanceof RegExp ? value.test(employee[key] || "") : employee[key] === value; })); },
    async create(input) { const employee = { _id: `employee-${employees.length + 1}`, ...input }; employees.push(employee); return employee; }
  };
  const CounterModel = {
    async updateOne({ _id }, update) { counters.set(_id, Math.max(counters.get(_id) || 0, update.$max.sequence)); },
    async findOneAndUpdate({ _id }, update) { const sequence = (counters.get(_id) || 0) + update.$inc.sequence; counters.set(_id, sequence); return { sequence }; }
  };
  return { users, employees, counters, UserModel, EmployeeModel, CounterModel };
}

const superAdmin = { _id: "super-admin-id", role: "super_admin" };
function account(role, suffix) {
  return {
    name: `Test ${role}`,
    email: `${role}${suffix}@example.com`,
    employeeId: `${role}-${suffix}`,
    loginId: `${role}.${suffix}`,
    department: "Operations",
    designation: "Coordinator",
    phone: "9876543210",
    joinedDate: "2026-01-15",
    role,
    status: "active",
    permissions: role === "admin" ? { dashboard: true, reports: true } : {},
    password: "ValidAccountPass2026!"
  };
}

test("Super Admin creates a hashed Admin with requested page permissions", async () => {
  const models = fakeModels();
  const result = await createUser(account("admin", "one"), superAdmin, { ...models, audit: async () => {} });
  assert.equal(result.role, "admin");
  assert.equal(result.portal, "admin-portal");
  assert.deepEqual(result.permissions, { dashboard: true, reports: true });
  assert.equal("passwordHash" in result, false);
  assert.equal(await bcrypt.compare("ValidAccountPass2026!", models.users[0].passwordHash), true);
  assert.equal(models.employees.length, 0);
});

test("Super Admin creates Staff and links its Employee directory row", async () => {
  const models = fakeModels();
  const result = await createUser(account("staff", "two"), superAdmin, { ...models, audit: async () => {} });
  assert.equal(result.role, "staff");
  assert.equal(result.portal, "staff-portal");
  assert.deepEqual(result.permissions, {});
  assert.equal(models.employees.length, 1);
  assert.equal(models.employees[0].userId, result._id);
  assert.equal(models.employees[0].employeeId, result.employeeId);
  assert.equal(models.users[0].joinedDate, "2026-01-15");
  assert.equal(models.employees[0].joinedDate, "2026-01-15");
});

test("Employee creation payload is fixed to Staff and rejects Admin role requests", () => {
  const body = { name: "Valid Staff", department: "Operations", designation: "Coordinator", phone: "9876543210", joinedDate: "2026-01-15", password: "ValidAccountPass2026!", role: "staff" };
  assert.equal(validateEmployeeAccountBody(body).role, "staff");
  assert.deepEqual(validateEmployeeAccountBody(body).permissions, {});
  assert.throws(() => validateEmployeeAccountBody({ ...body, role: "admin" }), error => error.code === "INVALID_ROLE");
});

test("Staff creation requires and stores exactly 10 phone digits on the shared account and employee records", async () => {
  const models = fakeModels();
  const { name, department, designation, joinedDate, role, status, password } = account("staff", "phone");
  const input = { name, department, designation, joinedDate, role, status, password, phone: "9876543210" };
  validateAccountBody(input);
  const result = await createUser(input, superAdmin, { ...models, audit: async () => {} });
  assert.equal(result.phone, input.phone);
  assert.equal(models.employees[0].phone, input.phone);
  for (const phone of ["", "123456789", "12345678901", "12345abcde", "+91 9876543210"]) assert.throws(() => validateAccountBody({ ...input, phone }), { code: phone ? "INVALID_PHONE" : "REQUIRED_FIELD" });
  assert.throws(() => validateAccountBody({ ...input, department: " " }), { code: "REQUIRED_FIELD" });
});

test("Staff work location is validated and synchronized across the User and Employee records", async () => {
  const models = fakeModels();
  const { name, department, designation, joinedDate, role, status, password, phone } = account("staff", "location");
  const input = { name, department, designation, joinedDate, role, status, password, phone, workLocation: "Bengaluru Office" };
  validateAccountBody(input);
  const result = await createUser(input, superAdmin, { ...models, audit: async () => {} });
  assert.equal(result.workLocation, "Bengaluru Office");
  assert.equal(models.employees[0].workLocation, "Bengaluru Office");
  assert.throws(() => validateAccountBody({ ...input, workLocation: "x".repeat(121) }), { code: "INVALID_FIELD" });
});

test("Staff account creation assigns the next unused EMP identifier", async () => {
  const models = fakeModels();
  models.users.push({ _id: "legacy-staff", role: "staff", employeeId: "emp-009" });
  models.employees.push({ _id: "legacy-directory", employeeId: "emp-010", userId: null });
  const input = { ...account("staff", "generated") };
  delete input.employeeId;
  const result = await createUser(input, superAdmin, { ...models, audit: async () => {} });
  assert.equal(result.employeeId, "EMP011");
  assert.equal(models.employees.filter(item => String(item.userId) === String(result._id)).length, 1);
});

test("identity reservation uses backend counters, produces matching email, and never reuses cancelled reservations", async () => {
  const models = fakeModels();
  const first = await reserveAccountIdentity("staff", " Alan Smith ", models);
  const second = await reserveAccountIdentity("staff", "Alan Smith", models);
  const admin = await reserveAccountIdentity("admin", "Alan Smith", models);
  assert.deepEqual(first, { employeeId: "EMP001", email: "alanemp001@projenius.in" });
  assert.deepEqual(second, { employeeId: "EMP002", email: "alanemp002@projenius.in" });
  assert.deepEqual(admin, { employeeId: "ADM001", email: "alanadm001@projenius.in" });
  await assert.rejects(createUser({ ...account("staff", "reserved"), name: "Different Name", reservation: first }, superAdmin, { ...models, audit: async () => {} }), error => error.code === "IDENTITY_RESERVATION_STALE");
  const next = await reserveAccountIdentity("staff", "Alan Smith", models);
  assert.equal(next.employeeId, "EMP003");
});

test("duplicate identifiers are rejected and role permission payloads are validated", async () => {
  const models = fakeModels();
  const input = account("admin", "dup");
  const reservation = await reserveAccountIdentity("admin", input.name, models);
  await createUser({ ...input, reservation }, superAdmin, { ...models, audit: async () => {} });
  await assert.rejects(createUser({ ...input, reservation }, superAdmin, { ...models, audit: async () => {} }), error => error.code === "IDENTITY_RESERVATION_STALE");
  const validAdminBody = { name: "Valid Admin", role: "admin", password: "ValidAccountPass2026!", department: "Operations", designation: "Coordinator", phone: "9876543210" };
  const validStaffBody = { ...validAdminBody, name: "Valid Staff", role: "staff", joinedDate: "2026-02-01" };
  assert.throws(() => validateAccountBody({ ...validAdminBody, permissions: { madeUpPage: true } }), error => error.code === "INVALID_PERMISSIONS");
  assert.throws(() => validateAccountBody({ ...account("admin", "no-id"), employeeId: "" }), error => error.code === "INVALID_FIELD");
  assert.throws(() => validateAccountBody({ ...account("staff", "generated"), employeeId: "" }), error => error.code === "INVALID_FIELD");
  assert.throws(() => validateAccountBody({ name: "Valid Staff", role: "staff", password: "ValidAccountPass2026!" }), error => error.code === "REQUIRED_FIELD");
  assert.throws(() => validateAccountBody({ ...validStaffBody, joinedDate: "2026-02-30" }), error => error.code === "INVALID_DATE");
  await assert.rejects(createUser({ ...account("staff", "missing-date"), joinedDate: "" }, superAdmin, { ...fakeModels(), audit: async () => {} }), error => error.code === "REQUIRED_FIELD");
  assert.equal(validateAccountBody({ ...validAdminBody, permissions: { "user-access": true } }).role, "admin");
  assert.throws(() => validateAccountBody({ ...validStaffBody, permissions: { reports: true } }), error => error.code === "INVALID_PERMISSIONS");
  assert.throws(() => validateAccountBody({ ...account("admin", "extra"), id: "" }), error => error.code === "INVALID_FIELD");
  assert.throws(() => validateAccountBody({ ...account("admin", "confirmation"), confirmPassword: "ValidAccountPass2026!" }), error => error.code === "INVALID_FIELD");
});

test("portal role matrix keeps Admin and Staff authentication separate", () => {
  assert.equal(portalAllowsRole("admin", "super_admin"), true);
  assert.equal(portalAllowsRole("admin", "admin"), true);
  assert.equal(portalAllowsRole("admin", "staff"), false);
  assert.equal(portalAllowsRole("staff", "staff"), true);
  assert.equal(portalAllowsRole("staff", "admin"), false);
  assert.equal(portalAllowsRole("staff", "super_admin"), false);
});

test("password reset payload accepts a strong matching password and rejects unsafe payloads", () => {
  const valid = { password: "ValidAccountPass2026!", confirmPassword: "ValidAccountPass2026!" };
  assert.equal(validatePasswordResetBody(valid), valid);
  assert.throws(() => validatePasswordResetBody({ ...valid, confirmPassword: "OtherPassword2026!" }), error => error.code === "PASSWORD_MISMATCH");
  assert.throws(() => validatePasswordResetBody({ password: "weak", confirmPassword: "weak" }), error => error.code === "WEAK_PASSWORD");
  assert.throws(() => validatePasswordResetBody({ ...valid, role: "super_admin" }), error => error.code === "INVALID_FIELD");
});

test("permission audit records include before and after grants and skip unchanged updates", async () => {
  const { changePermissions } = await import("../src/modules/users/users.service.js");
  const events = [];
  const audit = async (...event) => events.push(event);
  const target = { _id: "admin-1", role: "admin", permissions: { dashboard: true }, async save() {} };
  const actor = { _id: "super-1", role: "super_admin" };
  await changePermissions(target, { permissions: { dashboard: true } }, actor, audit);
  assert.equal(events.length, 0);
  const nextTarget = { _id: "admin-2", role: "admin", permissions: { dashboard: true }, async save() {} };
  await changePermissions(nextTarget, { permissions: { dashboard: false, reports: true } }, actor, audit);
  assert.deepEqual(events[0][4], { previousPermissions: { dashboard: true }, permissions: { dashboard: false, reports: true } });
});

test("status change audits deactivation and reactivation and avoids duplicate no-op entries", async () => {
  const { changeUserStatus } = await import("../src/modules/users/users.service.js");
  const events = [];
  const target = { _id: "staff-1", role: "staff", status: "active", sessionVersion: 0, async save() {} };
  const actor = { _id: "super-1", role: "super_admin" };
  const audit = async (...event) => events.push(event);
  const updateEmployee = async () => {};
  await changeUserStatus(target, "inactive", actor, { audit, updateEmployee });
  assert.equal(events.length, 1);
  assert.deepEqual(events[0][4], { previousStatus: "active", status: "inactive", transition: "deactivated" });
  await changeUserStatus(target, "inactive", actor, { audit, updateEmployee });
  assert.equal(events.length, 1);
  assert.equal(target.status, "inactive");
});
