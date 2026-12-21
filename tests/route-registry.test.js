import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { API_ROUTE_PREFIXES } from "../src/routes/index.js";
import { requirePermission, requireRoles } from "../src/shared/middleware/authentication.js";

const config = {
  nodeEnv: "test", origins: ["http://localhost:5173"], timeZone: "Asia/Kolkata",
  sameSite: "lax", secureCookie: false, sessionSecret: "test-session-secret-that-is-long-enough-for-tests"
};

async function withServer(t, callback) {
  const server = createApp(config).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return callback(`http://127.0.0.1:${server.address().port}/api`);
}

test("central API registry retains all frontend route prefixes", () => {
  assert.deepEqual(API_ROUTE_PREFIXES, [
    "/api/auth", "/api/users", "/api/users/employees", "/api/attendance", "/api/leaves",
    "/api/calendar", "/api/notifications", "/api/reports", "/api/settings", "/api/dashboard", "/api/work-reports", "/api/support"
  ]);
});

test("health routes and unknown routes return their documented responses", async t => withServer(t, async base => {
  const live = await fetch(`${base}/health/live`);
  assert.equal(live.status, 200);
  assert.deepEqual(await live.json(), { data: { status: "ok" } });
  const missing = await fetch(`${base}/not-registered`);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: { code: "NOT_FOUND", message: "The requested API route was not found." } });
}));

test("daily update APIs require an authenticated session before exposing staff or admin records", async t => withServer(t, async base => {
  const staff = await fetch(`${base}/work-reports/mine/today`, { headers: { "X-Portal": "staff" } });
  const staffUpdate = await fetch(`${base}/work-reports/mine/morning`, { method: "PUT", headers: { "X-Portal": "staff", "Content-Type": "application/json" }, body: JSON.stringify({ message: "A morning message" }) });
  const admin = await fetch(`${base}/work-reports/admin?date=2026-11-04`, { headers: { "X-Portal": "admin" } });
  assert.equal(staff.status, 401);
  assert.equal(staffUpdate.status, 403);
  assert.match((await staffUpdate.clone().json()).error.code, /^CSRF_/);
  assert.equal(admin.status, 401);
}));

test("morning and evening submission routes are registered behind CSRF and authentication", async t => withServer(t, async base => {
  const csrfResponse = await fetch(`${base}/auth/csrf`, { headers: { "X-Portal": "staff" } });
  assert.equal(csrfResponse.status, 200);
  const { data } = await csrfResponse.json();
  const cookie = csrfResponse.headers.get("set-cookie")?.split(";")[0];

  for (const period of ["morning", "evening"]) {
    const response = await fetch(`${base}/work-reports/mine/${period}`, {
      method: "PUT",
      headers: {
        "X-Portal": "staff",
        "X-CSRF-Token": data.csrfToken,
        Cookie: cookie,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ message: `A ${period} message` })
    });
    assert.equal(response.status, 401, `${period} route should reach its authentication guard`);
    assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
  }
}));

test("sending work suggestions requires a valid Admin session and CSRF token", async t => withServer(t, async base => {
  const csrfResponse = await fetch(`${base}/auth/csrf`, { headers: { "X-Portal": "admin" } });
  const { data } = await csrfResponse.json();
  const cookie = csrfResponse.headers.get("set-cookie")?.split(";")[0];
  const response = await fetch(`${base}/work-reports/admin/0123456789abcdef01234567/2026-11-05/suggestions`, {
    method: "POST",
    headers: { "X-Portal": "admin", "X-CSRF-Token": data.csrfToken, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Focus on the next milestone." })
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
}));

test("invalid portal selector is rejected instead of selecting an Admin session", async t => withServer(t, async base => {
  const response = await fetch(`${base}/auth/csrf`, { headers: { "X-Portal": "employee" } });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "INVALID_PORTAL");
}));

test("attendance photo retrieval is not publicly accessible", async t => withServer(t, async base => {
  const response = await fetch(`${base}/attendance/0123456789abcdef01234567/photo`, { headers: { "X-Portal": "admin" } });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
}));

test("employee profile photos are protected by the Admin employee route", async t => withServer(t, async base => {
  const response = await fetch(`${base}/users/employees/0123456789abcdef01234567/photo`, { headers: { "X-Portal": "staff" } });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error.code, "AUTH_REQUIRED");
}));

test("attendance correction and request APIs require authentication", async t => withServer(t, async base => {
  const history = await fetch(`${base}/attendance/0123456789abcdef01234567/corrections`, { headers: { "X-Portal": "admin" } });
  const audit = await fetch(`${base}/attendance/audit-history`, { headers: { "X-Portal": "admin" } });
  const requests = await fetch(`${base}/attendance/correction-requests`, { headers: { "X-Portal": "staff" } });
  const submit = await fetch(`${base}/attendance/correction-requests`, { method: "POST", headers: { "X-Portal": "staff", "Content-Type": "application/json" }, body: JSON.stringify({ date: "2026-12-01", requestedValues: { checkIn: "09:00" }, reason: "Forgot" }) });
  assert.equal(history.status, 401);
  assert.equal(audit.status, 401);
  assert.equal(requests.status, 401);
  assert.equal(submit.status, 403);
}));

test("employee photo access requires an Admin role and employee permission", () => {
  let roleError;
  requireRoles("admin", "super_admin")({ user: { role: "staff" } }, {}, error => { roleError = error; });
  assert.equal(roleError.status, 403);
  let permissionError;
  requirePermission("employees")({ user: { role: "admin", permissions: {} } }, {}, error => { permissionError = error; });
  assert.equal(permissionError.status, 403);
  let allowed;
  requirePermission("employees")({ user: { role: "super_admin" } }, {}, error => { allowed = error || null; });
  assert.equal(allowed, null);
});
