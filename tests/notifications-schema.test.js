import test from "node:test";
import assert from "node:assert/strict";
import Notification from "../src/modules/notifications/notifications.model.js";
import { deleteAllNotifications } from "../src/modules/notifications/notifications.service.js";

test("notification schema supports durable Admin event types and action metadata", () => {
  const notification = new Notification({
    employeeId: "64f000000000000000000001",
    title: "New Employee Added",
    body: "A staff account was created.",
    kind: "employee",
    relatedEntityId: "64f000000000000000000002",
    relatedEntityType: "User",
    actionUrl: "/employees",
    dedupeKey: "admin:employee:64f000000000000000000001:created"
  });
  assert.equal(notification.kind, "employee");
  assert.equal(notification.actionUrl, "/employees");
  assert.equal(notification.readAt, null);
  assert.equal(notification.validateSync(), undefined);
});

test("notification schema rejects unsupported event categories", () => {
  const notification = new Notification({ employeeId: "64f000000000000000000001", title: "Invalid", body: "Invalid", kind: "unknown" });
  assert.ok(notification.validateSync()?.errors.kind);
});

test("delete all notifications is scoped to the authenticated account ID", async () => {
  const original = Notification.deleteMany;
  let filter;
  Notification.deleteMany = async value => { filter = value; return { deletedCount: 4 }; };
  try {
    assert.deepEqual(await deleteAllNotifications("64f000000000000000000001"), { deleted: 4 });
    assert.deepEqual(filter, { employeeId: "64f000000000000000000001" });
  } finally { Notification.deleteMany = original; }
});
