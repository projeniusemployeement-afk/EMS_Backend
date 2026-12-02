import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { getAdminWorkReports, getMyWorkReports, getTodayWorkReport, markWorkSuggestionRead, sendWorkSuggestion, submitEveningUpdate, submitMorningUpdate } from "./workReports.service.js";

export const todayWorkReport = asyncHandler(async (request, response) => response.json({ data: await getTodayWorkReport(request.user, request.app.locals.timeZone) }));
export const myWorkReports = asyncHandler(async (request, response) => response.json(await getMyWorkReports(request.user, request.query)));
export const saveMorningUpdate = asyncHandler(async (request, response) => response.json({ data: await submitMorningUpdate(request.user, request.body, request.app.locals.timeZone) }));
export const saveEveningUpdate = asyncHandler(async (request, response) => response.json({ data: await submitEveningUpdate(request.user, request.body, request.app.locals.timeZone) }));
export const adminReports = asyncHandler(async (request, response) => response.json(await getAdminWorkReports(request.query, request.app.locals.timeZone)));
export const createAdminSuggestion = asyncHandler(async (request, response) => response.status(201).json({ data: await sendWorkSuggestion(request.user, request.params.employeeId, request.params.workDate, request.body) }));
export const readOwnSuggestion = asyncHandler(async (request, response) => response.json({ data: await markWorkSuggestionRead(request.user, request.params.suggestionId) }));
