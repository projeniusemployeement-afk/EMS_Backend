import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config/env.js";
import { dateField, identifier, pagePermission, password } from "../src/shared/utils/validators.js";
import { HttpError } from "../src/shared/errors/AppError.js";
import { validateAccountBody } from "../src/modules/users/users.validation.js";
import { parseLocationInput, validateAttendanceRange, validateLocationPayload } from "../src/modules/attendance/attendance.validation.js";
import { validateLogin } from "../src/modules/auth/auth.validation.js";
import { requirePermission, requireRoles } from "../src/shared/middleware/authentication.js";

test("config accepts blank Mongo credentials only in non-secret validation mode", () => {
  const config = loadConfig({ PORT: "5000", CLIENT_ORIGINS: "http://localhost:5173,http://localhost:5174", ORG_TIME_ZONE: "Asia/Kolkata" }, { requireSecrets: false });
  assert.equal(config.port, 5000);
  assert.equal(config.origins.length, 2);
  assert.equal(config.reverseGeocoderUrl, "https://nominatim.openstreetmap.org/reverse");
});

test("production requires valid S3-compatible attendance photo storage configuration", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production" }, { requireSecrets: false }), /PHOTO_STORAGE_BUCKET/);
  assert.throws(() => loadConfig({ NODE_ENV: "production", PHOTO_STORAGE_PROVIDER: "local" }, { requireSecrets: false }), /not allowed/);
  const config = loadConfig({ NODE_ENV: "production", PHOTO_STORAGE_BUCKET: "private-photos", PHOTO_STORAGE_ENDPOINT: "https://example.r2.cloudflarestorage.com", PHOTO_STORAGE_REGION: "auto", PHOTO_STORAGE_ACCESS_KEY_ID: "access", PHOTO_STORAGE_SECRET_ACCESS_KEY: "secret" }, { requireSecrets: false });
  assert.equal(config.photoStorageProvider, "s3");
  assert.equal(config.photoBucket, "private-photos");
  assert.throws(() => loadConfig({ PHOTO_STORAGE_PROVIDER: "s3", PHOTO_STORAGE_BUCKET: "private-photos", PHOTO_STORAGE_ENDPOINT: "http://example.test", PHOTO_STORAGE_ACCESS_KEY_ID: "access", PHOTO_STORAGE_SECRET_ACCESS_KEY: "secret" }, { requireSecrets: false }), /HTTPS/);
});

test("production reverse geocoder endpoint must use HTTPS", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production", REVERSE_GEOCODER_URL: "http://geocoder.example/reverse" }, { requireSecrets: false }), /HTTPS in production/);
  assert.doesNotThrow(() => loadConfig({ NODE_ENV: "production", REVERSE_GEOCODER_URL: "https://geocoder.example/reverse", PHOTO_STORAGE_BUCKET: "private", PHOTO_STORAGE_ENDPOINT: "https://storage.example.test", PHOTO_STORAGE_ACCESS_KEY_ID: "access", PHOTO_STORAGE_SECRET_ACCESS_KEY: "secret" }, { requireSecrets: false }));
});

test("server startup rejects missing secrets and short session keys", () => {
  assert.throws(() => loadConfig({ PORT: "5000" }), /MONGODB_URI/);
  assert.throws(() => loadConfig({ PORT: "5000", MONGODB_URI: "mongodb://invalid", SESSION_SECRET: "short" }), /at least 32/);
});

test("identifiers and dates are normalized and validated", () => {
  assert.equal(identifier("  Staff-101 ", "login ID"), "staff-101");
  assert.throws(() => dateField("2026-02-30", "date"), HttpError);
});

test("password strength and permission checks are server side", () => {
  assert.throws(() => password("short1"), HttpError);
  assert.equal(password("GoodPassword123"), "GoodPassword123");
  assert.equal(pagePermission({ role: "super_admin" }, "user-access"), true);
  assert.equal(pagePermission({ role: "admin", permissions: { reports: true } }, "reports"), true);
  assert.equal(pagePermission({ role: "admin", permissions: { reports: false } }, "reports"), false);
});

test("account validation accepts only Admin and Staff, with a strong initial password", () => {
  const valid = { name: "Casey Doe", role: "staff", password: "StrongPass2026!", joinedDate: "2026-01-15" };
  assert.equal(validateAccountBody(valid), valid);
  assert.throws(() => validateAccountBody({ ...valid, role: "super_admin" }), /Only Admin and Staff/);
  assert.throws(() => validateAccountBody({ ...valid, password: "weak" }), /Password must be/);
  assert.throws(() => validateAccountBody({ ...valid, secret: "unexpected" }), /Unknown or protected/);
});

test("login accepts a string account ID or email and enforces portal selection", () => {
  assert.equal(validateLogin({ loginId: "  EMP001 ", password: "pass", portal: "staff" }, "staff").loginId, "emp001");
  assert.equal(validateLogin({ identifier: " Person@Example.com ", password: "pass", portal: "admin" }, "admin").loginId, "person@example.com");
  assert.throws(() => validateLogin({ loginId: 123, password: "pass", portal: "staff" }, "staff"), /account ID or work email/);
  assert.throws(() => validateLogin({ loginId: "person", password: "pass", portal: "admin" }, "staff"), /does not match/);
  assert.throws(() => parseLocationInput({ location: "not-json" }), /Location data is invalid/);
  assert.deepEqual(parseLocationInput({ location: "{\"latitude\":1}" }), { latitude: 1 });
});

test("attendance location validation accepts browser accuracy in meters and keeps coordinates distinct", () => {
  const now = Date.parse("2026-10-28T04:00:00.000Z");
  const location = validateLocationPayload({ location: {
    latitude: 13.0827,
    longitude: 80.2707,
    accuracyMeters: 42.5,
    capturedAt: new Date(now - 1000).toISOString()
  } }, now);
  assert.equal(location.latitude, 13.0827);
  assert.equal(location.longitude, 80.2707);
  assert.equal(location.accuracyMeters, 42.5);
  assert.equal(location.capturedAt.valueOf(), now - 1000);
});

test("attendance location validation rejects missing, nonnumeric, negative, and over-limit accuracy with a field-specific error", () => {
  const now = Date.now();
  const base = { latitude: 13, longitude: 80, capturedAt: new Date(now).toISOString() };
  for (const accuracyMeters of [undefined, null, "Infinity", -1, 10000.1]) {
    assert.throws(() => validateLocationPayload({ location: { ...base, accuracyMeters } }, now), error => error.code === "LOCATION_ACCURACY_INVALID" && /meters/.test(error.message));
  }
});

test("attendance location validation rejects out-of-range coordinates and stale captures", () => {
  const now = Date.now();
  const valid = { latitude: 13, longitude: 80, accuracyMeters: 10, capturedAt: new Date(now).toISOString() };
  assert.throws(() => validateLocationPayload({ location: { ...valid, latitude: 91 } }, now), error => error.code === "INVALID_LOCATION_LATITUDE");
  assert.throws(() => validateLocationPayload({ location: { ...valid, capturedAt: new Date(now - 10 * 60 * 1000 - 1).toISOString() } }, now), error => error.code === "LOCATION_STALE");
});

test("attendance range validation checks date format and ordering", () => {
  assert.throws(() => validateAttendanceRange({ from: "2026-10-30", to: "2026-10-01" }), /start date/);
  assert.throws(() => validateAttendanceRange({ from: "10-01-2026" }), /YYYY-MM-DD/);
  assert.doesNotThrow(() => validateAttendanceRange({ from: "2026-10-01", to: "2026-10-30" }));
});

test("attendance-photo access guards reject Staff and admins without attendance permission", () => {
  let roleError;
  requireRoles("admin", "super_admin")({ user: { role: "staff" } }, {}, error => { roleError = error; });
  assert.equal(roleError.status, 403);
  let permissionError;
  requirePermission("attendance")({ user: { role: "admin", permissions: { attendance: false } } }, {}, error => { permissionError = error; });
  assert.equal(permissionError.status, 403);
  let allowed = false;
  requirePermission("attendance")({ user: { role: "admin", permissions: { attendance: true } } }, {}, error => { assert.equal(error, undefined); allowed = true; });
  assert.equal(allowed, true);
});
