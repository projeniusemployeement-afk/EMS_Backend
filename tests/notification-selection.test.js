import test from "node:test";
import assert from "node:assert/strict";
import { deleteSelectedNotifications } from "../src/modules/notifications/notifications.service.js";

const owner = "64f000000000000000000001";
const first = "64f000000000000000000002";
const second = "64f000000000000000000003";

test("selected notification deletion scopes to the signed-in owner and deduplicates IDs", async () => {
  let filter;
  const result = await deleteSelectedNotifications(owner, [first, second, first], {
    deleteMany: async value => { filter = value; return { deletedCount: 2 }; }
  });
  assert.deepEqual(filter, { employeeId: owner, _id: { $in: [first, second] } });
  assert.deepEqual(result, { deleted: 2 });
});

test("selected notification deletion rejects empty and malformed selections", async () => {
  await assert.rejects(deleteSelectedNotifications(owner, []), error => error.code === "INVALID_NOTIFICATION_SELECTION");
  await assert.rejects(deleteSelectedNotifications(owner, ["bad-id"]), error => error.code === "INVALID_NOTIFICATION_ID");
});
