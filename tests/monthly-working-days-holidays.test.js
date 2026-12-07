import test from "node:test";
import assert from "node:assert/strict";
import { getMonthlyWorkingDays, saveMonthlyWorkingDays } from "../src/modules/attendance/monthlyWorkingDays.service.js";

const user = { _id: "64f000000000000000000001", role: "admin", permissions: { settings: true } };
const published = { title: "Christmas", startDate: "2026-12-25", endDate: "2026-12-25", status: "Published", category: "Holiday" };
const draft = { title: "Draft holiday", startDate: "2026-12-26", endDate: "2026-12-26", status: "Draft", category: "Holiday" };

function calendarModel(events) {
  return {
    find: filter => ({ select: () => ({ lean: async () => events.filter(event => event.status === filter.status && event.category === filter.category && event.startDate <= filter.startDate.$lte && event.endDate >= filter.endDate.$gte) }) })
  };
}

test("working calendar derives unique published holiday dates and ignores drafts without timezone date shifts", async () => {
  const WorkingDaysModel = { findOne: () => ({ lean: async () => null }) };
  const result = await getMonthlyWorkingDays(user, "2026-12", { WorkingDaysModel, CalendarModel: calendarModel([published, draft, published]) });
  assert.deepEqual(result.holidays, [{ date: "2026-12-25", title: "Christmas" }]);
  assert.ok(result.holidays.every(item => /^2026-12-25$/.test(item.date)));
  assert.equal(result.holidays.some(item => item.title === "Draft holiday"), false);
});

test("saving regular working dates rejects published holidays and accepts ordinary dates", async () => {
  const CalendarModel = calendarModel([published]);
  let saved;
  const WorkingDaysModel = { findOneAndUpdate: (_filter, update) => ({ lean: async () => { saved = update.$set.workingDates; return { workingDates: saved, totalWorkingDays: saved.length }; } }) };
  await assert.rejects(saveMonthlyWorkingDays(user, "2026-12", { workingDates: ["2026-12-25"] }, { WorkingDaysModel, CalendarModel }), error => error.code === "PUBLISHED_HOLIDAY_WORKING_DATE");
  const result = await saveMonthlyWorkingDays(user, "2026-12", { workingDates: ["2026-12-24"] }, { WorkingDaysModel, CalendarModel });
  assert.deepEqual(result.workingDates, ["2026-12-24"]);
  assert.deepEqual(saved, ["2026-12-24"]);
});
