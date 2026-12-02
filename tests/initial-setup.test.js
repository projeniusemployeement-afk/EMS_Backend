import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { createInitialSuperAdmin, getSetupStatus } from "../src/modules/auth/auth.service.js";
import { createUser, changePermissions, changeUserStatus, resetPassword } from "../src/modules/users/users.service.js";
import User from "../src/modules/users/users.model.js";

function makeUserStore() {
  const records = [];
  const UserModel = {
    async init() {},
    async exists(filter) { await Promise.resolve(); return records.some(user => user.role === filter.role); },
    async create(input) {
      if (records.some(user => user.role === input.role && input.role === "super_admin")) {
        const error = new Error("duplicate super admin");
        error.code = 11000;
        error.keyPattern = { role: 1 };
        throw error;
      }
      if (records.some(user => user.loginId === input.loginId || user.employeeId === input.employeeId)) {
        const error = new Error("duplicate identifier");
        error.code = 11000;
        error.keyPattern = { loginId: 1 };
        throw error;
      }
      const user = { _id: `user-${records.length + 1}`, sessionVersion: 0, ...input };
      records.push(user);
      return user;
    }
  };
  return { UserModel, records };
}

const initialDetails = {
  name: "Avery Morgan", loginId: "avery.morgan", employeeId: "adm-001", email: "avery@example.com",
  password: "StrongPassword2026", confirmPassword: "StrongPassword2026"
};

test("setup status is public-state only and changes after first Super Admin registration", async () => {
  const { UserModel } = makeUserStore();
  assert.deepEqual(await getSetupStatus(UserModel), { setupRequired: true });
  const auditEvents = [];
  const created = await createInitialSuperAdmin(initialDetails, {
    UserModel,
    hashPassword: async value => `bcrypt-hash:${value}`,
    audit: async (...event) => auditEvents.push(event)
  });
  assert.equal(created.user.role, "super_admin");
  assert.equal("passwordHash" in created.user, false);
  assert.equal(created.sessionUser.sessionVersion, 0);
  assert.equal((await getSetupStatus(UserModel)).setupRequired, false);
  assert.equal(auditEvents.length, 1);
  assert.deepEqual(auditEvents[0][4], { role: "super_admin" });
});

test("initial registration hashes the password and rejects second registration", async () => {
  const { UserModel, records } = makeUserStore();
  await createInitialSuperAdmin(initialDetails, { UserModel, audit: async () => {} });
  assert.notEqual(records[0].passwordHash, initialDetails.password);
  assert.equal(await bcrypt.compare(initialDetails.password, records[0].passwordHash), true);
  await assert.rejects(createInitialSuperAdmin(initialDetails, { UserModel, audit: async () => {} }), error => error.code === "SETUP_CLOSED");
});

test("concurrent initial registrations can create at most one Super Admin", async () => {
  const { UserModel, records } = makeUserStore();
  const outcomes = await Promise.allSettled([
    createInitialSuperAdmin(initialDetails, { UserModel, hashPassword: async value => `hash:${value}`, audit: async () => {} }),
    createInitialSuperAdmin({ ...initialDetails, loginId: "second.admin", employeeId: "adm-002" }, { UserModel, hashPassword: async value => `hash:${value}`, audit: async () => {} })
  ]);
  assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(result => result.status === "rejected" && result.reason.code === "SETUP_CLOSED").length, 1);
  assert.equal(records.filter(user => user.role === "super_admin").length, 1);
});

test("initial setup ignores no privilege fields: role and permissions are rejected", async () => {
  const { UserModel, records } = makeUserStore();
  await assert.rejects(createInitialSuperAdmin({ ...initialDetails, role: "staff", permissions: { userAccess: true } }, { UserModel }), error => error.code === "INVALID_FIELD");
  assert.equal(records.length, 0);
});

test("Admin can create Staff only with User access permission; privileged account controls remain Super Admin only", async () => {
  const regularAdmin = { _id: "admin-1", role: "admin" };
  const adminWithUserAccess = { ...regularAdmin, permissions: { "user-access": true } };
  const staff = { _id: "staff-2", role: "staff" };
  const target = { _id: "staff-1", role: "staff", status: "active" };
  await assert.rejects(createUser({ role: "staff" }, regularAdmin), error => error.code === "ACCOUNT_CREATE_FORBIDDEN");
  await assert.rejects(createUser({ role: "admin" }, adminWithUserAccess), error => error.code === "ACCOUNT_CREATE_FORBIDDEN");
  await assert.rejects(createUser({ role: "staff" }, staff), error => error.code === "ACCOUNT_CREATE_FORBIDDEN");
  await assert.rejects(resetPassword(target, {}, regularAdmin), error => error.code === "SUPER_ADMIN_REQUIRED");
  await assert.rejects(changePermissions({ ...target, role: "admin" }, {}, regularAdmin), error => error.code === "SUPER_ADMIN_REQUIRED");
  await assert.rejects(changeUserStatus(target, "inactive", regularAdmin), error => error.code === "SUPER_ADMIN_REQUIRED");
});

test("User schema has a database-enforced single Super Admin index", () => {
  assert.ok(User.schema.indexes().some(([keys, options]) => keys.role === 1 && options.unique === true && options.partialFilterExpression?.role === "super_admin"));
});
