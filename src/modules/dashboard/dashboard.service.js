import Employee from "../employees/employees.model.js";
import Attendance from "../attendance/attendance.model.js";
import LeaveRequest from "../leaves/leaves.model.js";
import CalendarEvent from "../calendar/calendar.model.js";
import User from "../users/users.model.js";
import MonthlyWorkingDays from "../attendance/monthlyWorkingDays.model.js";
import { processAbsences } from "../attendance/attendance.controller.js";
import { localDateTimeParts, monthlyPenalty } from "../../shared/utils/dateTime.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { pagePermission } from "../../shared/utils/validators.js";

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthEnd = month => {
  const [year, number] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(year, number, 0)).getUTCDate()).padStart(2, "0")}`;
};

export async function getDashboardOverview(user, timeZone, requestedMonth, models = {}) {
  if (user.role !== "admin" && user.role !== "super_admin") throw new HttpError(403, "FORBIDDEN", "Admin access is required.");
  if (!pagePermission(user, "dashboard")) throw new HttpError(403, "FORBIDDEN", "This action is not included in your page permissions.");
  const currentDate = localDateTimeParts(new Date(), timeZone).date;
  const month = requestedMonth || currentDate.slice(0, 7);
  if (!monthPattern.test(String(month))) throw new HttpError(400, "INVALID_MONTH", "Dashboard month must use YYYY-MM format.");
  await (models.processAbsences || processAbsences)(timeZone);
  const start = `${month}-01`;
  const end = monthEnd(month);
  const through = end < currentDate ? end : currentDate;
  const UserModel = models.UserModel || User;
  const EmployeeModel = models.EmployeeModel || Employee;
  const AttendanceModel = models.AttendanceModel || Attendance;
  const LeaveModel = models.LeaveModel || LeaveRequest;
  const CalendarModel = models.CalendarModel || CalendarEvent;
  const WorkingDaysModel = models.WorkingDaysModel || MonthlyWorkingDays;
  const activeStaff = await UserModel.find({ role: "staff", status: "active" }).select("_id").lean();
  const staffIds = activeStaff.map(item => item._id);
  const profiles = await EmployeeModel.find({ userId: { $in: staffIds }, status: { $ne: "Inactive" } }).select("userId joinedDate").lean();
  const ids = profiles.map(item => item.userId);
  const profileById = new Map(profiles.map(item => [String(item.userId), item]));
  const [configuration, records, approvedLeaves, pendingLeaves, upcomingEvents] = await Promise.all([
    WorkingDaysModel.findOne({ year: Number(month.slice(0, 4)), month: Number(month.slice(5, 7)) }).select("workingDates").lean(),
    AttendanceModel.find({ employeeId: { $in: ids }, workDate: { $gte: start, $lte: through } }).select("employeeId workDate status checkOutAt").lean(),
    LeaveModel.find({ status: "Approved", employeeId: { $in: ids }, startDate: { $lte: through }, endDate: { $gte: start } }).select("employeeId startDate endDate").lean(),
    LeaveModel.countDocuments({ status: "Pending", employeeId: { $in: ids } }),
    CalendarModel.find({ status: { $in: ["Published", "published"] }, endDate: { $gte: currentDate } }).sort({ startDate: 1 }).limit(10).select("title category priority startDate endDate startTime endTime allDay audience").lean()
  ]);
  const configured = Boolean(configuration);
  const workDates = (configuration?.workingDates || []).filter(date => date >= start && date <= through);
  const byEmployeeDate = new Map(records.map(item => [`${item.employeeId}:${item.workDate}`, item]));
  const totals = { employees: activeStaff.length, present: 0, grace: 0, delayed: 0, absent: 0, onLeave: 0, incompleteCheckout: 0, pendingLeaves, companyWorkingDays: configured ? configuration.workingDates.length : null };
  const delayByEmployee = new Map();
  if (configured) for (const profile of profiles) for (const date of workDates) {
    if (profile.joinedDate && date < profile.joinedDate) continue;
    const attendance = byEmployeeDate.get(`${profile.userId}:${date}`);
    const onLeave = approvedLeaves.some(leave => String(leave.employeeId) === String(profile.userId) && leave.startDate <= date && leave.endDate >= date);
    const status = onLeave ? "Leave" : attendance?.status || (date < currentDate ? "Absent" : "");
    if (status === "Leave") totals.onLeave += 1;
    else if (status === "Absent") totals.absent += 1;
    else if (status === "Present") totals.present += 1;
    else if (status === "Grace Time") totals.grace += 1;
    else if (status === "Delayed") { totals.delayed += 1; delayByEmployee.set(String(profile.userId), (delayByEmployee.get(String(profile.userId)) || 0) + 1); }
    if (["Present", "Grace Time", "Delayed"].includes(status) && !attendance?.checkOutAt) totals.incompleteCheckout += 1;
  }
  return {
    month,
    configured,
    workingDates: configuration?.workingDates || [],
    totals,
    monthlyPenaltyUnits: [...delayByEmployee.values()].reduce((sum, count) => sum + monthlyPenalty(count), 0),
    upcomingEvents
  };
}
