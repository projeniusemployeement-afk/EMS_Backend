import MonthlyWorkingDays from "./monthlyWorkingDays.model.js";
import CalendarEvent from "../calendar/calendar.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { pagePermission } from "../../shared/utils/validators.js";

const monthKeyPattern = /^(\d{4})-(0[1-9]|1[0-2])$/;

function parseMonthKey(value) {
  const match = String(value || "").match(monthKeyPattern);
  if (!match) throw new HttpError(400, "INVALID_MONTH", "Month must use YYYY-MM format.");
  const year = Number(match[1]);
  if (year < 1900 || year > 2200) throw new HttpError(400, "INVALID_MONTH", "Year must be between 1900 and 2200.");
  return { year, month: Number(match[2]), monthKey: `${match[1]}-${match[2]}` };
}

function canReadConfiguration(user) {
  if (user.role === "staff") return true;
  if (["admin", "super_admin"].includes(user.role) && (pagePermission(user, "attendance") || pagePermission(user, "settings") || pagePermission(user, "reports"))) return true;
  throw new HttpError(403, "FORBIDDEN", "You do not have access to monthly working-day configurations.");
}

function datesInMonth(monthKey) {
  const { year, month } = parseMonthKey(monthKey);
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${monthKey}-${String(index + 1).padStart(2, "0")}`);
}

function holidayDatesForMonth(events, monthKey) {
  const dates = new Map();
  for (const event of events) {
    for (const date of datesInMonth(monthKey)) {
      if (event.startDate <= date && event.endDate >= date && !dates.has(date)) dates.set(date, { date, title: event.title });
    }
  }
  return [...dates.values()];
}

export async function getMonthlyWorkingDays(user, monthInput, models = {}) {
  canReadConfiguration(user);
  const { year, month, monthKey } = parseMonthKey(monthInput);
  const WorkingDaysModel = models.WorkingDaysModel || MonthlyWorkingDays;
  const CalendarModel = models.CalendarModel || CalendarEvent;
  const [configuration, events] = await Promise.all([
    WorkingDaysModel.findOne({ year, month }).lean(),
    CalendarModel.find({ status: "Published", category: "Holiday", startDate: { $lte: `${monthKey}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}` }, endDate: { $gte: `${monthKey}-01` } }).select("title startDate endDate").lean()
  ]);
  return {
    month: monthKey,
    year,
    monthNumber: month,
    configured: Boolean(configuration),
    workingDates: configuration?.workingDates || [],
    totalWorkingDays: configuration?.totalWorkingDays ?? null,
    holidays: holidayDatesForMonth(events, monthKey),
    createdAt: configuration?.createdAt || null,
    updatedAt: configuration?.updatedAt || null
  };
}

export async function getMonthlyWorkingDaysRange(user, fromInput, toInput, models = {}) {
  canReadConfiguration(user);
  const from = parseMonthKey(fromInput);
  const to = parseMonthKey(toInput);
  if (from.monthKey > to.monthKey) throw new HttpError(400, "INVALID_RANGE", "The start month must be before the end month.");
  const months = [];
  for (let year = from.year, month = from.month; year < to.year || year === to.year && month <= to.month;) {
    months.push({ year, month, monthKey: `${year}-${String(month).padStart(2, "0")}` });
    month += 1;
    if (month === 13) { month = 1; year += 1; }
  }
  if (months.length > 120) throw new HttpError(400, "RANGE_TOO_LARGE", "Working-day configuration ranges are limited to 120 months.");
  const WorkingDaysModel = models.WorkingDaysModel || MonthlyWorkingDays;
  const entries = await WorkingDaysModel.find({ $or: months.map(({ year, month }) => ({ year, month })) }).lean();
  const byMonth = new Map(entries.map(item => [`${item.year}-${String(item.month).padStart(2, "0")}`, item]));
  const configurations = months.map(({ year, month, monthKey }) => {
    const config = byMonth.get(monthKey);
    return { month: monthKey, year, monthNumber: month, configured: Boolean(config), workingDates: config?.workingDates || [], totalWorkingDays: config?.workingDates?.length ?? null };
  });
  return { from: from.monthKey, to: to.monthKey, configured: configurations.every(item => item.configured), configurations };
}

export async function saveMonthlyWorkingDays(user, monthInput, input, models = {}) {
  if (!["admin", "super_admin"].includes(user.role) || !pagePermission(user, "settings")) throw new HttpError(403, "FORBIDDEN", "Monthly working-day configuration requires Settings permission.");
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => key !== "workingDates")) throw new HttpError(400, "INVALID_FIELD", "Submit only the workingDates field; the total is calculated by the server.");
  const { year, month, monthKey } = parseMonthKey(monthInput);
  const allowedDates = new Set(datesInMonth(monthKey));
  if (!Array.isArray(input.workingDates)) throw new HttpError(400, "INVALID_WORKING_DATES", "workingDates must be an array of YYYY-MM-DD dates.");
  const dates = input.workingDates;
  if (dates.some(date => typeof date !== "string" || !allowedDates.has(date))) throw new HttpError(400, "INVALID_WORKING_DATE", "Every selected date must be valid and belong to the selected month.");
  if (new Set(dates).size !== dates.length) throw new HttpError(400, "DUPLICATE_WORKING_DATE", "A working date can be selected only once.");
  const CalendarModel = models.CalendarModel || CalendarEvent;
  const monthEnd = datesInMonth(monthKey).at(-1);
  const holidays = await CalendarModel.find({ status: "Published", category: "Holiday", startDate: { $lte: monthEnd }, endDate: { $gte: `${monthKey}-01` } }).select("title startDate endDate").lean();
  const publishedHolidayDates = new Set(holidayDatesForMonth(holidays, monthKey).map(item => item.date));
  if (dates.some(date => publishedHolidayDates.has(date))) throw new HttpError(400, "PUBLISHED_HOLIDAY_WORKING_DATE", "Published holiday dates cannot be selected as working days.");
  const workingDates = [...dates].sort();
  const WorkingDaysModel = models.WorkingDaysModel || MonthlyWorkingDays;
  let configuration;
  try {
    configuration = await WorkingDaysModel.findOneAndUpdate(
      { year, month },
      { $set: { workingDates, totalWorkingDays: workingDates.length, updatedBy: user._id }, $setOnInsert: { year, month, createdBy: user._id } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
  } catch (error) {
    if (error?.code !== 11000) throw error;
    configuration = await WorkingDaysModel.findOneAndUpdate(
      { year, month },
      { $set: { workingDates, totalWorkingDays: workingDates.length, updatedBy: user._id } },
      { new: true, runValidators: true }
    ).lean();
  }
  return { month: monthKey, year, monthNumber: month, configured: true, workingDates: configuration.workingDates, totalWorkingDays: configuration.totalWorkingDays, createdAt: configuration.createdAt, updatedAt: configuration.updatedAt };
}
