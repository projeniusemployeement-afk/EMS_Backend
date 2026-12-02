import test from "node:test";
import assert from "node:assert/strict";
import { getDashboardOverview } from "../src/modules/dashboard/dashboard.service.js";

const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value });

test("monthly dashboard counts active Staff employee-days using saved working dates and separates pending leave", async () => {
  const staff = [{ _id: "u1" }, { _id: "u2" }];
  const profiles = [{ userId: "u1", joinedDate: "2020-01-01" }, { userId: "u2", joinedDate: "2020-01-01" }];
  const models = {
    processAbsences: async () => {},
    UserModel: { find: filter => { assert.deepEqual(filter, { role: "staff", status: "active" }); return chain(staff); } },
    EmployeeModel: { find: () => chain(profiles) },
    WorkingDaysModel: { findOne: () => chain({ workingDates: ["2020-01-01", "2020-01-02"] }) },
    AttendanceModel: { find: () => chain([
      { employeeId: "u1", workDate: "2020-01-01", status: "Present", checkOutAt: new Date() },
      { employeeId: "u1", workDate: "2020-01-02", status: "Grace Time", checkOutAt: null },
      { employeeId: "u2", workDate: "2020-01-01", status: "Delayed", checkOutAt: new Date() }
    ]) },
    LeaveModel: {
      find: () => chain([{ employeeId: "u2", startDate: "2020-01-02", endDate: "2020-01-02" }]),
      countDocuments: async filter => { assert.equal(filter.status, "Pending"); return 3; }
    },
    CalendarModel: { find: () => chain([]) }
  };
  const result = await getDashboardOverview({ role: "admin", permissions: { dashboard: true } }, "Asia/Kolkata", "2020-01", models);
  assert.equal(result.month, "2020-01");
  assert.equal(result.totals.employees, 2);
  assert.equal(result.totals.companyWorkingDays, 2);
  assert.equal(result.totals.present, 1);
  assert.equal(result.totals.grace, 1);
  assert.equal(result.totals.delayed, 1);
  assert.equal(result.totals.onLeave, 1);
  assert.equal(result.totals.absent, 0);
  assert.equal(result.totals.pendingLeaves, 3);
  assert.equal(result.totals.incompleteCheckout, 1);
});

test("monthly dashboard rejects invalid month and dashboard users without permission", async () => {
  await assert.rejects(getDashboardOverview({ role: "admin", permissions: { dashboard: true } }, "Asia/Kolkata", "2026-13"), error => error.code === "INVALID_MONTH");
  await assert.rejects(getDashboardOverview({ role: "admin", permissions: {} }, "Asia/Kolkata", "2026-12"), error => error.code === "FORBIDDEN");
});
