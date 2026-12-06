import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { cancelLeave as cancel, getLeaves, reviewCancellation as reviewCancel, reviewLeave as review, submitLeave as submit } from "./leaves.service.js";
import { processAbsences } from "../attendance/attendance.controller.js";

export const listLeaves = asyncHandler(async (request, response) => response.json(await getLeaves(request.user, request.query)));
export const submitLeave = asyncHandler(async (request, response) => response.status(201).json({ data: await submit(request.user, request.body) }));
export const reviewLeave = asyncHandler(async (request, response) => {
  const result = await review(request.user, request.params.id, request.body);
  if (result.status === "Approved") await processAbsences(request.app.locals.timeZone);
  response.json({ data: result });
});
export const cancelLeave = asyncHandler(async (request, response) => response.json({ data: await cancel(request.user, request.params.id, request.body || {}) }));
export const reviewCancellation = asyncHandler(async (request, response) => {
  const result = await reviewCancel(request.user, request.params.id, request.body || {});
  if (result.status === "Cancelled") await processAbsences(request.app.locals.timeZone);
  response.json({ data: result });
});
