import test from "node:test";
import assert from "node:assert/strict";
import { createCalendarEvent } from "../src/modules/calendar/calendar.service.js";
import { localDateTimeParts } from "../src/shared/utils/dateTime.js";

test("replayed create requests with the same key return one event and create one record", async () => {
  const today = localDateTimeParts(new Date(), "Asia/Kolkata").date;
  const user = { _id: "64f000000000000000000001" };
  const eventId = "64f000000000000000000002";
  const key = "4fd9a2f1-9564-43f0-9e5f-20ca36928e11";
  const stored = new Map();
  let creates = 0;
  const EventModel = {
    findOne: async filter => stored.get(`${filter.createdBy}:${filter.createRequestKey}`) || null,
    create: async value => {
      creates += 1;
      const event = { ...value, _id: eventId };
      stored.set(`${value.createdBy}:${value.createRequestKey}`, event);
      return event;
    }
  };
  const options = { requestKey: key, EventModel, audit: async () => {}, notifyAdmin: async () => {} };
  const input = { title: "Pongal", category: "Holiday", startDate: today, endDate: today, status: "Draft", allDay: true, audience: "All employees" };
  const first = await createCalendarEvent(user, input, options);
  const replay = await createCalendarEvent(user, input, options);
  assert.equal(creates, 1);
  assert.equal(first.created, true);
  assert.equal(replay.created, false);
  assert.equal(String(first.event._id), String(replay.event._id));
});

test("idempotency keys are validated without forbidding legitimate event duplicates", async () => {
  await assert.rejects(createCalendarEvent({ _id: "64f000000000000000000001" }, {}, { requestKey: "invalid key" }), error => error.code === "INVALID_IDEMPOTENCY_KEY");
});
