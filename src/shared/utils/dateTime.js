export function parseClock(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(1[0-2]|0?[1-9]):([0-5]\d)(?::([0-5]\d))?\s*(AM|PM)$/i);
  if (match) return (Number(match[1]) % 12 + (match[4].toUpperCase() === "PM" ? 12 : 0)) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
  const twentyFour = value.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/);
  if (twentyFour) return Number(twentyFour[1]) * 3600 + Number(twentyFour[2]) * 60 + Number(twentyFour[3] || 0);
  return null;
}

export function attendanceStatusFromSeconds(seconds) {
  if (!Number.isFinite(seconds)) throw new TypeError("Attendance time must be valid seconds after midnight.");
  if (seconds < 10 * 3600 + 30 * 60) return "Present";
  if (seconds <= 10 * 3600 + 35 * 60) return "Grace Time";
  return "Delayed";
}

export function attendanceStatusFromClock(value) {
  const seconds = parseClock(value);
  return seconds === null ? null : attendanceStatusFromSeconds(seconds);
}

export function monthlyPenalty(delayedArrivals) {
  return Math.floor(Math.max(0, Number(delayedArrivals) || 0) / 2) * 0.5;
}

export function localDateTimeParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { date: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}:${values.second}`, seconds: Number(values.hour) * 3600 + Number(values.minute) * 60 + Number(values.second) };
}

export function isDateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
