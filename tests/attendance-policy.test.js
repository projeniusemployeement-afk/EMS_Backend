import test from "node:test";
import assert from "node:assert/strict";
import { resolveCheckInPolicy } from "../src/modules/attendance/attendance.controller.js";

const workingDay = {
  active: true,
  linkedEmployee: true,
  workingDaysConfigured: true,
  workingDate: true,
  approvedLeave: false,
  recordStatus: "",
  cutoffTime: "10:30"
};

test("eligible staff can check in before the configured cutoff on a working day", () => {
  assert.deepEqual(resolveCheckInPolicy({ ...workingDay, seconds: 10 * 3600 + 29 * 60 + 59 }), {
    status: "", checkInOpen: true, cutoffPassed: false, deadlineConfigured: true
  });
});

test("the exact cutoff closes check-in and resolves a missed check-in as absent", () => {
  assert.deepEqual(resolveCheckInPolicy({ ...workingDay, seconds: 10 * 3600 + 30 * 60 }), {
    status: "Absent", checkInOpen: false, cutoffPassed: true, deadlineConfigured: true
  });
});

test("Admin deadline changes are applied immediately to Staff eligibility", () => {
  const beforeNoon = resolveCheckInPolicy({ ...workingDay, seconds: 11 * 3600 + 59 * 60, cutoffTime: "12:00" });
  const atNoon = resolveCheckInPolicy({ ...workingDay, seconds: 12 * 3600, cutoffTime: "12:00" });
  const extendedDeadline = resolveCheckInPolicy({ ...workingDay, seconds: 12 * 3600 + 30 * 60, cutoffTime: "14:00" });
  assert.equal(beforeNoon.checkInOpen, true);
  assert.equal(atNoon.status, "Absent");
  assert.equal(atNoon.checkInOpen, false);
  assert.equal(extendedDeadline.checkInOpen, true);
});

test("approved leave takes precedence over the cutoff and absence status", () => {
  const result = resolveCheckInPolicy({ ...workingDay, seconds: 11 * 3600, approvedLeave: true });
  assert.equal(result.status, "Leave");
  assert.equal(result.checkInOpen, false);
});

test("company holidays and configured non-working dates close check-in without absence", () => {
  const holiday = resolveCheckInPolicy({ ...workingDay, seconds: 12 * 3600, holiday: true });
  const nonWorking = resolveCheckInPolicy({ ...workingDay, seconds: 12 * 3600, workingDate: false });
  assert.equal(holiday.status, "Holiday");
  assert.equal(holiday.checkInOpen, false);
  assert.equal(nonWorking.status, "Non-working day");
  assert.equal(nonWorking.checkInOpen, false);
});

test("unconfigured working-day calendars fail closed", () => {
  const result = resolveCheckInPolicy({ ...workingDay, seconds: 9 * 3600, workingDaysConfigured: false, workingDate: false });
  assert.equal(result.status, "Not Configured");
  assert.equal(result.checkInOpen, false);
});

test("an unset deadline fails closed instead of substituting a frontend or server default", () => {
  const result = resolveCheckInPolicy({ ...workingDay, seconds: 9 * 3600, cutoffTime: "" });
  assert.equal(result.status, "Deadline Not Configured");
  assert.equal(result.checkInOpen, false);
});

test("existing attendance states prevent a duplicate check-in", () => {
  const checkedIn = resolveCheckInPolicy({ ...workingDay, seconds: 9 * 3600, recordStatus: "Present" });
  const absent = resolveCheckInPolicy({ ...workingDay, seconds: 9 * 3600, recordStatus: "Absent" });
  assert.equal(checkedIn.status, "Present");
  assert.equal(checkedIn.checkInOpen, false);
  assert.equal(absent.status, "Absent");
  assert.equal(absent.checkInOpen, false);
});
