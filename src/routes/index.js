import { Router } from "express";
import mongoose from "mongoose";
import authRoutes from "../modules/auth/auth.routes.js";
import userRoutes from "../modules/users/users.routes.js";
import employeeRoutes from "../modules/employees/employees.routes.js";
import attendanceRoutes from "../modules/attendance/attendance.routes.js";
import leaveRoutes from "../modules/leaves/leaves.routes.js";
import calendarRoutes from "../modules/calendar/calendar.routes.js";
import notificationRoutes from "../modules/notifications/notifications.routes.js";
import reportRoutes from "../modules/reports/reports.routes.js";
import settingsRoutes from "../modules/settings/settings.routes.js";
import dashboardRoutes from "../modules/dashboard/dashboard.routes.js";
import workReportRoutes from "../modules/work-reports/workReports.routes.js";
import supportRoutes from "../modules/support/support.routes.js";

const routeModules = [
  ["/auth", authRoutes], ["/users", userRoutes], ["/users/employees", employeeRoutes], ["/attendance", attendanceRoutes],
  ["/leaves", leaveRoutes], ["/calendar", calendarRoutes],
  ["/notifications", notificationRoutes], ["/reports", reportRoutes], ["/settings", settingsRoutes],
  ["/dashboard", dashboardRoutes], ["/work-reports", workReportRoutes], ["/support", supportRoutes]
];

export function createApiRouter() {
  const router = Router();
  router.get("/health/live", (_request, response) => response.json({ data: { status: "ok" } }));
  router.get("/health/ready", (_request, response) => {
    const ready = mongoose.connection.readyState === 1;
    response.status(ready ? 200 : 503).json({ data: { status: ready ? "ready" : "not_ready", database: ready ? "connected" : "disconnected" } });
  });
  for (const [path, featureRouter] of routeModules) router.use(path, featureRouter);
  return router;
}

export const API_ROUTE_PREFIXES = Object.freeze(routeModules.map(([path]) => `/api${path}`));
