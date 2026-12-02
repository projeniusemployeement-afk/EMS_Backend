import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { getSharedSettings, updateUserSettings } from "./settings.service.js";

export const getSettings = asyncHandler(async (request, response) => {
  response.set("Cache-Control", "private, no-store, no-cache, must-revalidate");
  response.json({ data: await getSharedSettings(request.user._id) });
});

export const updateSettings = asyncHandler(async (request, response) => {
  response.json({ data: await updateUserSettings(request.user._id, request.body) });
});
