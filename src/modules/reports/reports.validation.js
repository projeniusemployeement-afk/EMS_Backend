import { HttpError } from "../../shared/errors/AppError.js";
import { dateField, identifier, text } from "../../shared/utils/validators.js";

export function validateReportQuery(query) {
  const from = dateField(query.from, "from date");
  const to = dateField(query.to, "to date");
  if (from > to) throw new HttpError(400, "INVALID_RANGE", "The report start date must not follow its end date.");
  const department = query.department ? text(query.department, "department", { max: 100 }) : "";
  const employeeId = query.employeeId ? identifier(query.employeeId, "employee ID") : "";
  return { from, to, department, employeeId };
}
