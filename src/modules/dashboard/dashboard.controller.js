import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { getDashboardOverview } from "./dashboard.service.js";

export const dashboardOverview = timeZone => asyncHandler(async (request, response) => response.json({ data: await getDashboardOverview(request.user, timeZone, request.query.month) }));
