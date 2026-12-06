import test from "node:test";
import assert from "node:assert/strict";
import { cancelLeave, reviewLeave } from "../src/modules/leaves/leaves.service.js";

const staffId = "64f000000000000000000001";
const adminId = "64f000000000000000000002";
const leaveId = "64f000000000000000000003";
const staff = { _id: staffId, role: "staff" };
const baseLeave = { _id: leaveId, employeeId: staffId, type: "Annual leave", status: "Pending", startDate: "2026-11-03", endDate: "2026-11-03", days: 1, reason: "Personal", createdAt: new Date("2026-10-30T00:00:00Z") };
const dto = async ([item]) => [{ id: String(item._id), status: item.status, cancelledAt: item.cancelledAt }];
const query = value => ({ lean: async () => value });

test("staff cancellation atomically scopes by owner and Pending status, then audits the transition", async () => {
  let criteria, update, options, auditData;
  const result = await cancelLeave(staff, leaveId, {
    LeaveModel: {
      findOneAndUpdate: async (...args) => {
        [criteria, update, options] = args;
        return { ...baseLeave, status: "Cancelled", ...update.$set };
      }
    },
    audit: async (...args) => { auditData = args; },
    notify: async () => {},
    dto
  });
  assert.deepEqual(criteria, { _id: leaveId, employeeId: staffId, status: "Pending" });
  assert.equal(update.$set.status, "Cancelled");
  assert.equal(update.$set.cancelledBy, staffId);
  assert.ok(update.$set.cancelledAt instanceof Date);
  assert.deepEqual(options, { new: true, runValidators: true });
  assert.equal(result.status, "Cancelled");
  assert.equal(auditData[1], "leave.cancelled");
});

test("staff cannot cancel another person's request or a request no longer pending", async () => {
  let ownerQuery;
  await assert.rejects(cancelLeave(staff, leaveId, { reason: "Changed plans",
    LeaveModel: {
      findOneAndUpdate: async () => null,
      findOne: filter => { ownerQuery = filter; return query(null); }
    },
    audit: async () => assert.fail("must not audit an unsuccessful cancellation")
  }), error => error.status === 404 && error.code === "LEAVE_NOT_FOUND");
  assert.deepEqual(ownerQuery, { _id: leaveId, employeeId: staffId });

  await assert.rejects(cancelLeave(staff, leaveId, { reason: "Changed plans",
    LeaveModel: {
      findOneAndUpdate: async () => null,
      findOne: () => query({ ...baseLeave, status: "Approved" })
    }
  }), error => error.status === 409 && error.code === "LEAVE_NOT_CANCELLABLE");
});

test("repeat cancellation is rejected and only staff can call cancellation service", async () => {
  await assert.rejects(cancelLeave(staff, leaveId, {
    LeaveModel: {
      findOneAndUpdate: async () => null,
      findOne: () => query({ ...baseLeave, status: "Cancelled" })
    }
  }), error => error.status === 409 && error.code === "LEAVE_ALREADY_CANCELLED");
  await assert.rejects(cancelLeave({ _id: adminId, role: "admin" }, leaveId), error => error.status === 403);
});

test("admin review cannot race a completed cancellation", async () => {
  let criteria;
  await assert.rejects(reviewLeave({ _id: adminId, role: "admin" }, leaveId, { status: "Approved" }, {
    LeaveModel: {
      findOneAndUpdate: async filter => { criteria = filter; return null; },
      findById: () => query({ ...baseLeave, status: "Cancelled" })
    },
    NotificationModel: { create: async () => assert.fail("cancelled request must not notify as reviewed") },
    audit: async () => assert.fail("cancelled request must not be audited as reviewed")
  }), error => error.status === 409 && error.code === "LEAVE_CANCELLED");
  assert.deepEqual(criteria, { _id: leaveId, status: "Pending", employeeId: { $ne: adminId } });
});

test("admin approval and rejection retain the Pending-only workflow", async () => {
  for (const status of ["Approved", "Rejected"]) {
    let criteria, notification, auditData;
    const result = await reviewLeave({ _id: adminId, role: "admin" }, leaveId, { status, reason: status === "Rejected" ? "Insufficient staffing" : "" }, {
      LeaveModel: {
        findOneAndUpdate: async (filter, update, options) => {
          criteria = { filter, update, options };
          return { ...baseLeave, ...update.$set };
        }
      },
      NotificationModel: { create: async value => { notification = value; } },
      audit: async (...args) => { auditData = args; },
      dto
    });
    assert.equal(criteria.filter.status, "Pending");
    assert.equal(criteria.update.$set.status, status);
    assert.equal(criteria.options.runValidators, true);
    assert.equal(notification.title, `Leave request ${status.toLowerCase()}`);
    assert.equal(auditData[1], "leave.reviewed");
    assert.equal(result.status, status);
  }
});
