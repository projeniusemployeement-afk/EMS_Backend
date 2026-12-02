import test from "node:test";
import assert from "node:assert/strict";
import { attendanceStatusFromClock, attendanceStatusFromSeconds, monthlyPenalty, localDateTimeParts, parseClock } from "../src/shared/utils/dateTime.js";

test("attendance boundary times are exact and server-calculated", () => {
  assert.equal(attendanceStatusFromClock("10:29:59 AM"), "Present");
  assert.equal(attendanceStatusFromClock("10:30:00 AM"), "Grace Time");
  assert.equal(attendanceStatusFromClock("10:35:00 AM"), "Grace Time");
  assert.equal(attendanceStatusFromClock("10:35:01 AM"), "Delayed");
  assert.equal(attendanceStatusFromClock("25:00"), null);
  assert.equal(attendanceStatusFromSeconds(10 * 3600 + 35 * 60), "Grace Time");
});

test("penalty matches floor(delayed arrivals / 2) * 0.5", () => {
  assert.equal(monthlyPenalty(0), 0);
  assert.equal(monthlyPenalty(1), 0);
  assert.equal(monthlyPenalty(2), 0.5);
  assert.equal(monthlyPenalty(3), 0.5);
  assert.equal(monthlyPenalty(4), 1);
  assert.equal(monthlyPenalty(6), 1.5);
  assert.equal(monthlyPenalty(8), 2);
  assert.equal(monthlyPenalty(-5), 0);
});

test("work date and wall clock follow the configured organization timezone", () => {
  const result = localDateTimeParts(new Date("2026-10-26T04:59:00.000Z"), "Asia/Kolkata");
  assert.equal(result.date, "2026-10-26");
  assert.equal(result.time, "10:29:00");
  assert.equal(result.seconds, 10 * 3600 + 29 * 60);
});

test("clock parsing accepts both UI 12-hour and API 24-hour values", () => {
  assert.equal(parseClock("05:45 PM"), 17 * 3600 + 45 * 60);
  assert.equal(parseClock("17:45:00"), 17 * 3600 + 45 * 60);
});
