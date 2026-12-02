# Backend architecture refactor audit

Audit date: 2026-10-26. This audit was recorded before the architecture refactor. It covers the complete non-generated file inventories of `Admin-Portal/`, `StaffPortal/`, and `backend/`, the current API clients/routes/models, project manifests, existing docs, and the installed test coverage. Secret files were not printed or included in this report.

## Existing application and route flow

- Admin has separate `/login`, `/home`, `/dashboard`, employees, attendance, leave, calendar, reports, profile, settings, and user-access pages. Its React route table is in `Admin-Portal/src/routes/routeConfig.js`; `src/routes/AppRoutes.jsx` owns authentication bootstrap, API data loading, navigation, access checks, and nearly every API mutation. The API client in `src/services/api.js` uses `X-Portal: admin`, credentialed cookies, and CSRF.
- Staff has login, dashboard, attendance/history/calendar, check-in/check-out, leave/history, profile, notifications, and support pages. `StaffPortal/src/App.jsx` owns session bootstrap, route navigation, all shared page data, check-in photo upload, checkout, leave, and notification mutations. `src/api.js` uses `X-Portal: staff`, credentialed cookies, and CSRF.
- Both clients use the established flat API namespace (`/api/auth`, `/api/users`, `/api/attendance`, `/api/leaves`, `/api/calendar`, `/api/notifications`, `/api/reports`, `/api/settings`, `/api/dashboard`). Route moves must preserve these URLs unless a separately versioned compatibility plan is added.
- Business records are read from the API; only UI theme preference remains in browser storage. Prior demo fixtures and validators remain in the frontend source but are not loaded into live app state. No fixture migration or database reset is safe by default.

## Backend architecture findings

- Routes, controllers, models, middleware, services, and utilities are split by technical category. All route registration is in `src/app.js`; there is no shared route registry or health feature module.
- Feature controllers perform persistence and business work directly. Validation is mixed into controllers and the generic `validators.js`; no feature validation modules exist.
- Only user/account operations and audit writing have service modules. `server.js` is small and connects MongoDB before app creation, but graceful shutdown handles only two signals and does not guard repeated shutdown.
- `app.js` composes CORS, Helmet, body limits, two portal-specific session middleware instances, CSRF, health checks, and every route. Session storage falls back to MemoryStore when MongoDB is not connected; production `server.js` connects first.
- Feature schemas rely on Mongoose pluralization instead of explicit collection names. Session storage uses `sessions`, rather than a documented stable collection constant. Some schemas declare both field-level indexes and compound indexes; index declarations need deduplication. The Mongo database name comes from the configured URI and is not enforced in app code.
- Controllers mix request parsing, field validation, database queries, response mapping, side effects, and audit calls. `contentController.js`, `userController.js`, and `attendanceController.js` are the largest feature files. There is no evidence of circular imports in the current module graph, but the technical-layer import structure makes feature ownership less clear.
- Page permission middleware currently gates broad resource routes. Create/update/delete/publish actions do not have distinct action permissions. Super Admin-only account endpoints are server guarded; regular admins cannot use them. Audit logs are written for sensitive operations, but there is no audit-log read route/UI.
- Account creation hashes passwords and does not return the hash. Bootstrap is CLI-only and refuses when a Super Admin exists. Login uses a rate limiter and generic failure response. Password reset is backend-only and has no secure delivery mechanism.
- Attendance uses a unique `(employeeId, workDate)` index, server time, timezone-aware classification, bounded/signature-checked private photo storage, and owner-scoped staff reads. GPS remains browser supplied. No schedule model exists; absence must remain unavailable. Penalty and status rules are in a shared pure utility with tests.
- Reports return an unpaginated date-range dataset; the Admin client currently loads a wide range for client-side filters. This is suitable only for modest demo data and should be bounded or moved to server-side filter requests before production scale.

## Persistence and security contract

- Existing models: User, Employee, Attendance, LeaveRequest, CalendarEvent, Notification, AuditLog, and DailyWorkReport. No support workflow exists; do not add a support collection without a persisted authorized workflow.
- User is the identity/authentication collection. Employee holds directory metadata and can be unlinked from a login account. Attendance/leave/notifications reference User identity; content uses audience strings and publication state.
- Portal sessions use separate cookie names and X-Portal selection, with server role checks and CSRF. Unknown portal header values currently default to Admin and should be rejected explicitly.
- `backend/.env` exists and is gitignored; only placeholder example/config metadata was reviewed. Do not display secret values. No live Atlas URI, database name, or production origins are assumed.
- The existing docs under `backend/docs/` had only `FRONTEND-AUDIT.md`; architecture, schema, API, setup, and security docs were missing. The README had a stale generic session-cookie name and broad pagination statement that need correction.

## Baseline verification and refactor plan

- Prior baseline: Admin and Staff production builds passed; backend had 10 passing database-independent/unit HTTP tests. No Atlas connection or browser end-to-end test was performed.
- Preserve API URL/shape, portal roles, session separation, front-end state transitions, status/penalty rules, and bootstrap behavior while moving modules into feature folders.
- Add shared configuration modules and route index; move feature controllers/routes/services/models/calculators/validation together; retain only shared auth models/utilities where multiple modules depend on them.
- Use explicit collection names matching the requested stable names. Keep session collection name stable and add TTL/index configuration without running destructive database operations.
- Expand tests around exports/registry, route/auth boundaries, validators/calculators, and schema collection/index declarations. Database-dependent lifecycle tests require a dedicated test URI and will not use the configured `.env` database.
- Refresh documentation after implementation. Support delivery, password delivery, work schedules, cloud photo storage, and automatic demo-data import remain deferred.
