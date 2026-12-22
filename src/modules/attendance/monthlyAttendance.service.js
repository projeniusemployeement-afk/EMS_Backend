import Attendance from "./attendance.model.js";
import Employee from "../employees/employees.model.js";
import User from "../users/users.model.js";
import LeaveRequest from "../leaves/leaves.model.js";
import CalendarEvent from "../calendar/calendar.model.js";
import MonthlyWorkingDays from "./monthlyWorkingDays.model.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { pagePermission } from "../../shared/utils/validators.js";
import { localDateTimeParts } from "../../shared/utils/dateTime.js";
import AttendanceCorrectionRequest from "./attendanceCorrectionRequest.model.js";
import { buildMonthlyDeductionDetails, calculateEmployeeMonthlyTotals } from "./monthlyAttendanceCalculations.js";

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const presentStatuses = new Set(["Present", "Grace Time", "Delayed"]);
const dateAtMonthDay = (month, day) => `${month}-${String(day).padStart(2, "0")}`;
const regexEscape = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const workingDateConfigurationDays = (dates, joinedDate) => dates.filter(date => !joinedDate || date >= joinedDate).length;

export async function getMonthlyAttendance(user, query, timeZone, models = {}) {
  if (!monthPattern.test(String(query.month || ""))) throw new HttpError(400, "INVALID_MONTH", "Month must use YYYY-MM format.");
  if (user.role !== "staff" && !pagePermission(user, "attendance")) throw new HttpError(403, "FORBIDDEN", "This action is not included in your page permissions.");
  const AttendanceModel = models.AttendanceModel || Attendance;
  const EmployeeModel = models.EmployeeModel || Employee;
  const UserModel = models.UserModel || User;
  const LeaveModel = models.LeaveModel || LeaveRequest;
  const CalendarModel = models.CalendarModel || CalendarEvent;
  const WorkingDaysModel = models.WorkingDaysModel || MonthlyWorkingDays;
  const CorrectionRequestModel = models.CorrectionRequestModel || AttendanceCorrectionRequest;
  let employeeUserId = user._id;
  let employee = null;
  if (user.role !== "staff") {
    if (query.employeeId) {
      employee = await EmployeeModel.findOne({ employeeId: new RegExp(`^${regexEscape(query.employeeId)}$`, "i") }).select("userId employeeId name department status joinedDate").lean();
      if (!employee || employee.status === "Inactive") throw new HttpError(404, "EMPLOYEE_NOT_FOUND", "The employee could not be found.");
      employeeUserId = employee.userId;
    } else {
      employeeUserId = null;
    }
  } else {
    employee = await EmployeeModel.findOne({ userId: user._id }).select("userId employeeId name department status joinedDate").lean();
  }
  const monthStart = `${query.month}-01`;
  const [year, monthNum] = query.month.split("-").map(Number);
  const monthEnd = dateAtMonthDay(query.month, new Date(Date.UTC(year, monthNum, 0)).getUTCDate());
  const users = employeeUserId ? [{ _id: employeeUserId }] : await UserModel.find({ role: "staff", status: "active" }).select("_id").lean();
  const ids = users.map(item => item._id);
  const [attendance, leaves, holidays, correctionRequests, employees, workingDayConfiguration] = await Promise.all([
    AttendanceModel.find({ employeeId: { $in: ids }, workDate: { $gte: monthStart, $lte: monthEnd } }).lean(),
    LeaveModel.find({ employeeId: { $in: ids }, status: "Approved", startDate: { $lte: monthEnd }, endDate: { $gte: monthStart } }).select("employeeId startDate endDate type status reason reviewedBy reviewedAt").lean(),
    CalendarModel.find({ status: "Published", category: "Holiday", startDate: { $lte: monthEnd }, endDate: { $gte: monthStart } }).select("title startDate endDate").lean(),
    CorrectionRequestModel.find({ employeeId: { $in: ids }, workDate: { $gte: monthStart, $lte: monthEnd } }).select("employeeId workDate requestedValues reason status reviewReason reviewerName reviewedAt createdAt").lean(),
    employee ? [employee] : EmployeeModel.find({ userId: { $in: ids }, status: { $ne: "Inactive" } }).select("userId employeeId name department joinedDate").lean(),
    WorkingDaysModel.findOne({ year, month: monthNum }).lean()
  ]);
  const configured = Boolean(workingDayConfiguration);
  const holidayCovers = date => holidays.find(item => item.startDate <= date && item.endDate >= date);
  const configuredWorkingDates = workingDayConfiguration?.workingDates || [];
  const holidayDates = new Set(Array.from({ length: Number(monthEnd.slice(-2)) }, (_, index) => dateAtMonthDay(query.month, index + 1)).filter(date => Boolean(holidayCovers(date))));
  const monthWorkingDates = configuredWorkingDates.filter(date => !holidayDates.has(date));
  const workingDateSet = new Set(monthWorkingDates);
  const attendanceByKey = new Map(attendance.map(item => [`${item.employeeId}:${item.workDate}`, item]));
  const employeeByUser = new Map(employees.map(item => [String(item.userId), item]));
  const leaveCovers = (id, date) => leaves.find(item => String(item.employeeId) === String(id) && item.startDate <= date && item.endDate >= date);
  const correctionsByKey = new Map();
  for (const request of correctionRequests) {
    const key = `${request.employeeId}:${request.workDate}`;
    const list = correctionsByKey.get(key) || [];
    list.push(request);
    correctionsByKey.set(key, list);
  }
  const today = localDateTimeParts(new Date(), timeZone).date;
  const daysInMonth = Number(monthEnd.slice(-2));
  const records = [];
  const perEmployee = [];
  for (const person of users) {
    const profile = employeeByUser.get(String(person._id));
    if (!profile || profile.status === "Inactive") continue;
    if (query.department && profile.department !== query.department) continue;
    const rows = [];
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = dateAtMonthDay(query.month, day);
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      const source = attendanceByKey.get(`${person._id}:${date}`);
      const leave = leaveCovers(person._id, date);
      const holiday = holidayCovers(date);
      const isHoliday = Boolean(holiday);
      const isWorkingDay = workingDateSet.has(date) && !isHoliday && (!profile.joinedDate || date >= profile.joinedDate);
      let status = "Not Configured";
      if (!configured && isHoliday) status = source?.status && presentStatuses.has(source.status) ? source.status : "Holiday";
      else if (!configured) {
        if (source?.status === "Leave" || leave) status = "Approved Leave";
        else if (source) status = source.status;
      } else if (isWorkingDay) {
        if (leave || source?.status === "Leave") status = "Approved Leave";
        else if (source?.status === "Absent") status = "Absent";
        else if (source?.status === "Delayed") status = "Delayed";
        else if (source?.status === "Grace Time") status = "Grace Time";
        else if (source?.status === "Half-day") status = "Half-day";
        else if (source?.status === "Permission") status = "Permission";
        else if (source && source.status === "Present") status = "Present";
        else if (date < today) status = "Absent";
        else status = "Working day";
      } else if (isHoliday) status = source?.status && presentStatuses.has(source.status) ? source.status : "Holiday";
      else if (source) status = source.status;
      else if (configured && (weekday === 0 || weekday === 6)) status = "Weekly off";
      else status = configured ? "Non-working day" : "Not Configured";
      const workHours = source?.checkInAt && source?.checkOutAt ? Math.max(0, new Date(source.checkOutAt) - new Date(source.checkInAt)) : null;
      const dayCorrections = correctionsByKey.get(`${person._id}:${date}`) || [];
      const row = { date, day: new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }), checkIn: source?.checkInTime || "", checkOut: source?.checkOutTime || "", workingHours: workHours == null ? source?.checkInAt ? "Pending" : "" : `${Math.floor(workHours / 3600000)}h ${String(Math.floor(workHours % 3600000 / 60000)).padStart(2, "0")}m`, status, arrivalClassification: ["Grace Time", "Delayed"].includes(status) ? status : "", delay: status === "Delayed", isWorkingDay, attendanceId: source?._id ? String(source._id) : "", incompleteCheckout: Boolean(source?.checkInAt && !source?.checkOutAt), hasPhoto: Boolean(source?.photoStorageKey), location: source?.location || null, gpsCaptured: Boolean(source?.location?.latitude != null && source?.location?.longitude != null), source: source?.source || (source?.checkInAt ? "employee_gps" : ""), employeeId: profile.employeeId, employeeName: profile.name, department: profile.department || "", leaveDetails: leave ? { type: leave.type, reason: leave.reason, status: leave.status, reviewedAt: leave.reviewedAt || null } : null, correctionRequests: dayCorrections.map(item => ({ id: String(item._id), status: item.status, reason: item.reason, reviewReason: item.reviewReason || "", requestedValues: item.requestedValues, reviewerName: item.reviewerName || "", reviewedAt: item.reviewedAt || null })) };
      rows.push(row);
    }
    const totals = calculateEmployeeMonthlyTotals(rows, { configured, totalWorkingDays: configured ? workingDateConfigurationDays(monthWorkingDates, profile.joinedDate) : null, joinedDate: profile.joinedDate, today });
    const correctionCounts = {
      Pending: correctionRequests.filter(item => String(item.employeeId) === String(person._id) && ["Pending", "Reviewing"].includes(item.status)).length,
      Approved: correctionRequests.filter(item => String(item.employeeId) === String(person._id) && item.status === "Approved").length,
      Rejected: correctionRequests.filter(item => String(item.employeeId) === String(person._id) && item.status === "Rejected").length
    };
    const deductionDetails = buildMonthlyDeductionDetails(rows);
    const summary = { employeeId: profile.employeeId, employeeName: profile.name, department: profile.department || "", ...totals, permissionDays: null, halfDays: null, correctionCounts, deductionDetails };
    perEmployee.push({ ...summary, rows });
    records.push(...rows);
  }
  return { month: query.month, configured, workingDates: monthWorkingDates, companyWorkingDays: configured ? monthWorkingDates.length : null, employee: user.role === "staff" ? perEmployee[0] || null : query.employeeId ? perEmployee[0] || null : null, summary: query.employeeId || user.role === "staff" ? perEmployee[0] || null : null, summaries: perEmployee.map(({ rows: _rows, ...item }) => item), records, timeZone };
}
