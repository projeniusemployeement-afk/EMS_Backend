import test from "node:test";
import assert from "node:assert/strict";
import { getEmployeeProfilePhoto } from "../src/modules/employees/employees.controller.js";

function query(value) { return { select() { return this; }, lean: async () => value }; }
function responseRecorder() {
  return { headers: {}, set(headers) { Object.assign(this.headers, headers); return this; }, send(body) { this.body = body; return this; } };
}

test("employee photo uses the selected employee's linked Staff account storage key", async () => {
  const employeeId = "employee-record-2";
  const userId = "staff-user-2";
  let lookedUpUser;
  let retrievedKey;
  const EmployeeModel = { findById: id => { assert.equal(id, employeeId); return query({ userId }); } };
  const UserModel = { findById: id => { lookedUpUser = id; return query({ profilePhotoStorageKey: "photo-key-2" }); } };
  const storage = { get: async key => { retrievedKey = key; return Buffer.from("webp-image"); } };
  const response = responseRecorder();
  let error;
  await getEmployeeProfilePhoto(storage, { EmployeeModel, UserModel })({ params: { id: employeeId } }, response, reason => { error = reason; });
  assert.equal(error, undefined);
  assert.equal(lookedUpUser, userId);
  assert.equal(retrievedKey, "photo-key-2");
  assert.equal(response.headers["Cache-Control"], "private, no-store");
  assert.deepEqual(response.body, Buffer.from("webp-image"));
});

test("employee photo returns a missing-photo error without fetching storage", async () => {
  const EmployeeModel = { findById: () => query({ userId: "staff-user-without-photo" }) };
  const UserModel = { findById: () => query({ profilePhotoStorageKey: "" }) };
  const response = responseRecorder();
  let error;
  await getEmployeeProfilePhoto({ get: async () => assert.fail("storage should not be queried") }, { EmployeeModel, UserModel })({ params: { id: "employee-record" } }, response, reason => { error = reason; });
  assert.equal(error.code, "PROFILE_PHOTO_NOT_FOUND");
});
