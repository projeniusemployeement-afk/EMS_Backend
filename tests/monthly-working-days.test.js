import test from "node:test";
import assert from "node:assert/strict";
import { getMonthlyWorkingDays, getMonthlyWorkingDaysRange, saveMonthlyWorkingDays } from "../src/modules/attendance/monthlyWorkingDays.service.js";

const valueQuery = value => ({ select() { return this; }, lean: async () => value });

test("monthly working-day configuration calculates its total and updates one month record", async () => {
  let captured;
  const WorkingDaysModel = {
    findOneAndUpdate: (filter, update, options) => {
      captured = { filter, update, options };
      return valueQuery({ year: 2027, month: 3, workingDates: update.$set.workingDates, totalWorkingDays: update.$set.totalWorkingDays, createdAt: new Date("2027-01-01"), updatedAt: new Date("2027-01-02") });
    }
  };
  const result = await saveMonthlyWorkingDays({ _id: "admin-id", role: "super_admin" }, "2027-03", { workingDates: ["2027-03-31", "2027-03-02"] }, { WorkingDaysModel, CalendarModel: { find: () => valueQuery([]) } });
  assert.equal(result.totalWorkingDays, 2);
  assert.deepEqual(result.workingDates, ["2027-03-02", "2027-03-31"]);
  assert.deepEqual(captured.filter, { year: 2027, month: 3 });
  assert.equal(captured.update.$setOnInsert.createdBy, "admin-id");
  assert.equal(captured.options.upsert, true);
  assert.equal(captured.options.runValidators, true);
});

test("monthly working-day configuration rejects duplicates, invalid dates, wrong months and unauthorized changes", async () => {
  const admin = { _id: "a1", role: "admin", permissions: { settings: true } };
  await assert.rejects(saveMonthlyWorkingDays(admin, "2027-02", { workingDates: ["2027-02-02", "2027-02-02"] }, {}), error => error.code === "DUPLICATE_WORKING_DATE");
  await assert.rejects(saveMonthlyWorkingDays(admin, "2027-02", { workingDates: ["2027-02-29"] }, {}), error => error.code === "INVALID_WORKING_DATE");
  await assert.rejects(saveMonthlyWorkingDays(admin, "2027-02", { workingDates: ["2027-03-01"] }, {}), error => error.code === "INVALID_WORKING_DATE");
  await assert.rejects(saveMonthlyWorkingDays(admin, "2027-02", { workingDates: [], totalWorkingDays: 999 }, {}), error => error.code === "INVALID_FIELD");
  await assert.rejects(saveMonthlyWorkingDays({ _id: "s1", role: "staff" }, "2027-02", { workingDates: [] }, {}), error => error.code === "FORBIDDEN");
  await assert.rejects(saveMonthlyWorkingDays({ _id: "a2", role: "admin", permissions: {} }, "2027-02", { workingDates: [] }, {}), error => error.code === "FORBIDDEN");
});

test("staff and authorized admins retrieve the same saved dates and holiday markers", async () => {
  const models = {
    WorkingDaysModel: { findOne: () => valueQuery({ year: 2027, month: 3, workingDates: ["2027-03-01", "2027-03-02"], totalWorkingDays: 2, createdAt: new Date("2027-01-01"), updatedAt: new Date("2027-01-02") }) },
    CalendarModel: { find: () => valueQuery([{ title: "Company Day", startDate: "2027-03-02", endDate: "2027-03-02" }]) }
  };
  const result = await getMonthlyWorkingDays({ _id: "staff", role: "staff" }, "2027-03", models);
  assert.equal(result.configured, true);
  assert.equal(result.totalWorkingDays, 2);
  assert.deepEqual(result.workingDates, ["2027-03-01", "2027-03-02"]);
  assert.deepEqual(result.holidays, [{ date: "2027-03-02", title: "Company Day" }]);
  const missing = await getMonthlyWorkingDays({ _id: "staff", role: "staff" }, "2027-04", {
    WorkingDaysModel: { findOne: () => valueQuery(null) },
    CalendarModel: { find: () => valueQuery([]) }
  });
  assert.equal(missing.configured, false);
  assert.equal(missing.totalWorkingDays, null);
});

test("working-day range lookup returns saved months and reports missing months without fallback values", async () => {
  const result = await getMonthlyWorkingDaysRange({ _id: "admin", role: "admin", permissions: { reports: true } }, "2027-02", "2027-03", {
    WorkingDaysModel: { find: () => ({ lean: async () => [{ year: 2027, month: 2, workingDates: ["2027-02-01", "2027-02-02"], totalWorkingDays: 2 }] }) }
  });
  assert.equal(result.configured, false);
  assert.equal(result.configurations[0].totalWorkingDays, 2);
  assert.equal(result.configurations[1].configured, false);
  assert.equal(result.configurations[1].totalWorkingDays, null);
  await assert.rejects(getMonthlyWorkingDaysRange({ role: "staff" }, "2027-03", "2027-02", { WorkingDaysModel: { find: () => ({ lean: async () => [] }) } }), error => error.code === "INVALID_RANGE");
});
