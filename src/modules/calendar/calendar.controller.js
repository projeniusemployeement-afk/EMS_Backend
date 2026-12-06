import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { createCalendarEvent, deleteCalendarEvent, getCalendarEvents, updateCalendarEvent } from "./calendar.service.js";

export const listEvents = asyncHandler(async (request, response) => response.json(await getCalendarEvents(request.user, request.query)));
export const createEvent = asyncHandler(async (request, response) => {
  const result = await createCalendarEvent(request.user, request.body, { requestKey: request.get("Idempotency-Key") || "" });
  response.status(result.created ? 201 : 200).json({ data: result.event });
});
export const updateEvent = asyncHandler(async (request, response) => response.json({ data: await updateCalendarEvent(request.user, request.params.id, request.body) }));
export const deleteEvent = asyncHandler(async (request, response) => { await deleteCalendarEvent(request.user, request.params.id); response.status(204).end(); });
