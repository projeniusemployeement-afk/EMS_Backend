import { HttpError } from "../../shared/errors/AppError.js";
import { dateField } from "../../shared/utils/validators.js";

export function validateReportQuery(query) {
  const from = dateField(query.from, "from date");
  const to = dateField(query.to, "to date");
  if (from > to) throw new HttpError(400, "INVALID_RANGE", "The report start date must not follow its end date.");
  return { from, to };
}
