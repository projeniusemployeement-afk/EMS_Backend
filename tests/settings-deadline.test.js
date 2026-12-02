import test from "node:test";
import assert from "node:assert/strict";
import { getSharedSettings, updateUserSettings } from "../src/modules/settings/settings.service.js";

function query(value) {
  return {
    select() { return this; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
  };
}

function settingsFixture() {
  const saves = { admin: 0, owner: 0 };
  const admin = { preferences: { weekStartsMonday: true }, save: async () => { saves.admin += 1; } };
  const owner = { preferences: { absenceCutoffTime: "10:30" }, save: async () => { saves.owner += 1; } };
  const queries = [];
  const UserModel = {
    findOne(filter) { queries.push(filter); return query(owner); },
    findById() { return query(admin); }
  };
  return { UserModel, admin, owner, saves, queries };
}

test("Admin deadline changes persist as shared settings and are returned to portal readers", async () => {
  const fixture = settingsFixture();
  const result = await updateUserSettings("admin-1", { absenceCutoffTime: "12:00" }, fixture);
  assert.equal(fixture.owner.preferences.absenceCutoffTime, "12:00");
  assert.equal(fixture.saves.owner, 1);
  assert.equal(fixture.saves.admin, 0);
  assert.equal(result.absenceCutoffTime, "12:00");
  assert.deepEqual(fixture.queries[0], { role: "super_admin", status: "active" });
  assert.equal((await getSharedSettings("admin-1", fixture)).absenceCutoffTime, "12:00");
});

test("Admin deadline settings reject invalid or non-HH:mm values", async () => {
  const fixture = settingsFixture();
  for (const value of ["24:00", "12:60", "noon", ""]) {
    await assert.rejects(updateUserSettings("admin-1", { absenceCutoffTime: value }, fixture), error => error.code === "INVALID_TIME");
  }
  assert.equal(fixture.saves.owner, 0);
});
