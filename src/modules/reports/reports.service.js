import Attendance from "../attendance/attendance.model.js";
import Employee from "../employees/employees.model.js";
import User from "../users/users.model.js";
import { monthlyPenalty } from "../../shared/utils/dateTime.js";

export async function buildAttendanceReport(query, range) {
  const { from, to } = range;
  const filter = { workDate: { $gte: from, $lte: to } };
  if (query.employeeId) {
    const employee = await Employee.findOne({ employeeId: String(query.employeeId).toLowerCase() }).select("userId").lean();
    filter.employeeId = employee?.userId || null;
  }
  if (query.department) {
    const employeeIds = (await Employee.find({ department: query.department }).select("userId").lean()).map(item => item.userId);
    filter.employeeId = { $in: employeeIds };
  }
  const records = await Attendance.find(filter).sort({ workDate: 1 }).lean();
  const employeeIds = [...new Set(records.map(item => String(item.employeeId)))];
  const [employees, users] = await Promise.all([
    Employee.find({ userId: { $in: employeeIds } }).select("userId employeeId name department").lean(),
    User.find({ _id: { $in: employeeIds } }).select("employeeId name department").lean()
  ]);
  const byUser = new Map(employees.map(item => [String(item.userId), item]));
  const userById = new Map(users.map(item => [String(item._id), item]));
  const data = records.map(item => {
    const employee = byUser.get(String(item.employeeId));
    const user = userById.get(String(item.employeeId));
    return { id: String(item._id), employeeId: employee?.employeeId || user?.employeeId || String(item.employeeId), employee: employee || user ? { name: employee?.name || user?.name || "Employee profile unavailable", department: employee?.department || user?.department || "" } : null, employeeLinkMissing: !employee, date: item.workDate, checkIn: item.checkInTime, checkOut: item.checkOutTime || "", status: item.status, incompleteCheckout: !item.checkOutAt };
  });
  const counts = { total: data.length, present: 0, grace: 0, delayed: 0, incompleteCheckout: data.filter(item => item.incompleteCheckout).length };
  for (const item of data) counts[item.status === "Present" ? "present" : item.status === "Grace Time" ? "grace" : "delayed"] += 1;
  const firstMonth = `${from.slice(0, 7)}-01`;
  const lastMonthStart = `${to.slice(0, 7)}-01`;
  const monthAfterTo = new Date(`${lastMonthStart}T00:00:00Z`);
  monthAfterTo.setUTCMonth(monthAfterTo.getUTCMonth() + 1);
  const throughLastMonth = new Date(monthAfterTo.valueOf() - 86400000).toISOString().slice(0, 10);
  const delayedForPenalty = await Attendance.find({ ...filter, workDate: { $gte: firstMonth, $lte: throughLastMonth }, status: "Delayed" }).select("employeeId workDate").lean();
  const monthlyDelayed = new Map();
  for (const item of delayedForPenalty) {
    const key = `${item.employeeId}:${item.workDate.slice(0, 7)}`;
    monthlyDelayed.set(key, (monthlyDelayed.get(key) || 0) + 1);
  }
  const departments = new Map();
  for (const item of data) {
    const department = item.employee?.department || "Unassigned";
    const value = departments.get(department) || { department, total: 0, present: 0, grace: 0, delayed: 0 };
    value.total += 1;
    value[item.status === "Present" ? "present" : item.status === "Grace Time" ? "grace" : "delayed"] += 1;
    departments.set(department, value);
  }
  const employeeFilter = { status: { $ne: "Inactive" } };
  if (query.department) employeeFilter.department = query.department;
  if (query.employeeId) employeeFilter.employeeId = String(query.employeeId).toLowerCase();
  const employeeOptions = await Employee.find(employeeFilter).select("employeeId name department designation status").sort({ name: 1 }).lean();
  return {
    records: data,
    employees: employeeOptions.map(item => ({ id: item.employeeId, employeeId: item.employeeId, name: item.name, department: item.department, designation: item.designation, status: item.status })),
    summary: { ...counts, onTimePercentage: counts.total ? Math.round((counts.present + counts.grace) / counts.total * 100) : 0, monthlyPenalty: [...monthlyDelayed.values()].reduce((sum, value) => sum + monthlyPenalty(value), 0) },
    departments: [...departments.values()]
  };
}
