import Attendance from "../attendance/attendance.model.js";
import Employee from "../employees/employees.model.js";
import User from "../users/users.model.js";
import { monthlyPenalty } from "../../shared/utils/dateTime.js";

const regexEscape = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const statusKeys = { Present: "present", "Grace Time": "grace", Delayed: "delayed", Absent: "absent", Leave: "approvedLeave", Permission: "permissionDays", "Half-day": "halfDays" };

function durationMinutes(record) {
  if (!record.checkInAt || !record.checkOutAt) return null;
  const start = new Date(record.checkInAt).valueOf();
  const end = new Date(record.checkOutAt).valueOf();
  const duration = end - start;
  return Number.isFinite(start) && Number.isFinite(end) && duration > 0 && duration <= 24 * 60 * 60 * 1000 ? duration / 60_000 : null;
}

export async function buildAttendanceReport(query, range, models = {}) {
  const AttendanceModel = models.AttendanceModel || Attendance;
  const EmployeeModel = models.EmployeeModel || Employee;
  const UserModel = models.UserModel || User;
  const filter = { workDate: { $gte: range.from, $lte: range.to } };
  const employeeFilter = { status: { $ne: "Inactive" } };
  if (query.department) employeeFilter.department = String(query.department);
  const employeeOptions = await EmployeeModel.find(employeeFilter).select("userId employeeId name department designation status").sort({ name: 1 }).lean();
  if (query.employeeId) {
    const pattern = new RegExp(`^${regexEscape(query.employeeId)}$`, "i");
    const selected = employeeOptions.find(item => pattern.test(item.employeeId));
    filter.employeeId = selected?.userId || null;
  } else if (query.department) {
    filter.employeeId = { $in: employeeOptions.map(item => item.userId).filter(Boolean) };
  }

  const records = await AttendanceModel.find(filter).sort({ workDate: 1 }).lean();
  const userIds = [...new Set(records.map(item => String(item.employeeId)))];
  const [profiles, users] = await Promise.all([
    EmployeeModel.find({ userId: { $in: userIds } }).select("userId employeeId name department").lean(),
    UserModel.find({ _id: { $in: userIds } }).select("employeeId name department").lean()
  ]);
  const byUser = new Map(profiles.map(item => [String(item.userId), item]));
  const userById = new Map(users.map(item => [String(item._id), item]));
  const data = records.map(item => {
    const id = String(item.employeeId);
    const employee = byUser.get(id);
    const user = userById.get(id);
    const minutes = durationMinutes(item);
    const hasCheckIn = Boolean(item.checkInAt && item.checkInTime && item.status !== "Absent" && item.status !== "Leave");
    return {
      id: String(item._id), employeeId: employee?.employeeId || user?.employeeId || id,
      employee: employee || user ? { name: employee?.name || user?.name || "Employee profile unavailable", department: employee?.department || user?.department || "" } : null,
      employeeLinkMissing: !employee, date: item.workDate, checkIn: item.checkInTime || "", checkOut: item.checkOutTime || "",
      checkInAt: item.checkInAt || null, checkOutAt: item.checkOutAt || null, workingMinutes: minutes,
      status: item.status, incompleteCheckout: hasCheckIn && !item.checkOutAt
    };
  });
  const counts = { total: data.length, present: 0, attended: 0, grace: 0, delayed: 0, absent: 0, approvedLeave: 0, permissionDays: 0, halfDays: 0, incompleteCheckout: 0 };
  const departments = new Map();
  const monthlyDelayed = new Map();
  for (const item of data) {
    const key = statusKeys[item.status];
    if (key) counts[key] += 1;
    if (item.status === "Present" || item.status === "Grace Time" || item.status === "Delayed" || item.status === "Half-day") counts.attended += 1;
    if (item.incompleteCheckout) counts.incompleteCheckout += 1;
    if (item.status === "Delayed") {
      const monthKey = `${item.employeeId}:${item.date.slice(0, 7)}`;
      monthlyDelayed.set(monthKey, (monthlyDelayed.get(monthKey) || 0) + 1);
    }
    const department = item.employee?.department || "Unassigned";
    const row = departments.get(department) || { department, total: 0, present: 0, grace: 0, delayed: 0, absent: 0, approvedLeave: 0, permissionDays: 0, halfDays: 0, totalWorkingMinutes: 0, validWorkingDurationCount: 0 };
    row.total += 1;
    if (key) row[key] += 1;
    if (item.workingMinutes != null) { row.totalWorkingMinutes += item.workingMinutes; row.validWorkingDurationCount += 1; }
    departments.set(department, row);
  }
  const eligible = counts.present + counts.grace + counts.delayed + counts.absent + counts.halfDays;
  for (const department of departments.values()) {
    const denominator = department.present + department.grace + department.delayed + department.absent + department.halfDays;
    department.presentPercentage = denominator ? Math.round((department.present + department.grace + department.delayed + department.halfDays * 0.5) / denominator * 1000) / 10 : null;
    department.delayedPercentage = denominator ? Math.round(department.delayed / denominator * 1000) / 10 : null;
    department.absentPercentage = denominator ? Math.round(department.absent / denominator * 1000) / 10 : null;
    department.averageWorkingHours = department.validWorkingDurationCount ? Math.round(department.totalWorkingMinutes / department.validWorkingDurationCount / 60 * 100) / 100 : null;
  }
  return {
    records: data,
    employees: employeeOptions.map(item => ({ id: item.employeeId, employeeId: item.employeeId, name: item.name, department: item.department, designation: item.designation, status: item.status })),
    summary: { ...counts, eligibleAttendanceDays: eligible, onTimePercentage: counts.attended ? Math.round((counts.present + counts.grace) / counts.attended * 100) : null, attendanceCredit: counts.present + counts.grace + counts.delayed + counts.halfDays * 0.5, monthlyPenalty: [...monthlyDelayed.values()].reduce((sum, value) => sum + monthlyPenalty(value), 0) },
    departments: [...departments.values()]
  };
}
