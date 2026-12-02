import { HttpError } from "../../shared/errors/AppError.js";
import { isDateKey } from "../../shared/utils/dateTime.js";

export function validateAttendanceRange(query) {
  if (query.from && !isDateKey(query.from) || query.to && !isDateKey(query.to)) throw new HttpError(400, "INVALID_DATE", "Attendance dates must use YYYY-MM-DD.");
  if (query.from && query.to && query.from > query.to) throw new HttpError(400, "INVALID_RANGE", "The attendance start date must be before its end date.");
}

export function parseLocationInput(body) {
  let location = body?.location;
  if (typeof location === "string") {
    try { location = JSON.parse(location); } catch { throw new HttpError(400, "INVALID_LOCATION", "Location data is invalid."); }
  }
  if (!location || typeof location !== "object" || Array.isArray(location)) throw new HttpError(400, "LOCATION_REQUIRED", "Location is required to check in.");
  return location;
}

function coordinateValue(value, field, minimum, maximum) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new HttpError(400, `INVALID_LOCATION_${field.toUpperCase()}`, `Location ${field} must be a finite number between ${minimum} and ${maximum} degrees.`);
  }
  return value;
}

export function validateLocationPayload(body, now = Date.now()) {
  const location = parseLocationInput(body);
  const latitude = coordinateValue(location.latitude, "latitude", -90, 90);
  const longitude = coordinateValue(location.longitude, "longitude", -180, 180);
  const accuracyMeters = location.accuracyMeters;
  if (typeof accuracyMeters !== "number" || !Number.isFinite(accuracyMeters) || accuracyMeters < 0 || accuracyMeters > 10000) {
    throw new HttpError(400, "LOCATION_ACCURACY_INVALID", "Location accuracy must be a finite value from 0 to 10,000 meters. Refresh your location and retry.");
  }
  const capturedAt = new Date(location.capturedAt);
  if (!Number.isFinite(capturedAt.valueOf()) || capturedAt.valueOf() > now + 30000 || now - capturedAt.valueOf() > 10 * 60 * 1000) {
    throw new HttpError(400, "LOCATION_STALE", "Location capture is missing or older than 10 minutes. Refresh your location and retry.");
  }
  return { latitude, longitude, accuracyMeters, capturedAt };
}
