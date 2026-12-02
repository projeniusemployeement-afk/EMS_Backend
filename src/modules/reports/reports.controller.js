import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { buildAttendanceReport } from "./reports.service.js";
import { validateReportQuery } from "./reports.validation.js";

export const attendanceReport = asyncHandler(async (request, response) => {
  const range = validateReportQuery(request.query);
  response.json({ data: await buildAttendanceReport(request.query, range) });
});
