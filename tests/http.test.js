import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";

const config = {
  nodeEnv: "test",
  port: 0,
  origins: ["http://localhost:5173", "http://localhost:5174"],
  timeZone: "Asia/Kolkata",
  sameSite: "lax",
  secureCookie: false,
  sessionSecret: "test-session-secret-that-is-long-enough-for-tests"
};

test("Admin and Staff receive independent session cookies and CSRF tokens", async t => {
  const server = createApp(config).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/auth/csrf`;
  const getToken = async portal => {
    const response = await fetch(base, { headers: { Origin: "http://localhost:5173", "X-Portal": portal } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "http://localhost:5173");
    return { token: (await response.json()).data.csrfToken, cookie: response.headers.get("set-cookie") };
  };
  const admin = await getToken("admin");
  const staff = await getToken("staff");
  assert.match(admin.cookie, /projenius\.admin\.sid=/);
  assert.match(staff.cookie, /projenius\.staff\.sid=/);
  assert.notEqual(admin.token, staff.token);
});

test("mutating requests require the CSRF token for the selected portal session", async t => {
  const server = createApp(config).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const csrfResponse = await fetch(`${base}/auth/csrf`, { headers: { "X-Portal": "staff" } });
  const { csrfToken } = (await csrfResponse.json()).data;
  const cookie = csrfResponse.headers.get("set-cookie").split(";")[0];
  const rejected = await fetch(`${base}/auth/logout`, { method: "POST", headers: { "X-Portal": "staff", Cookie: cookie, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(rejected.status, 403);
  const acceptedCsrf = await fetch(`${base}/auth/logout`, { method: "POST", headers: { "X-Portal": "staff", Cookie: cookie, "X-CSRF-Token": csrfToken, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(acceptedCsrf.status, 401);
});

test("production app refuses to start without Mongo-backed sessions", () => {
  const productionConfig = { ...config, nodeEnv: "production", secureCookie: true };
  assert.throws(() => createApp(productionConfig), /MongoDB session storage is required/);
});
