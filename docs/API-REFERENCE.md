# API reference

Base path is `/api`. Requests use JSON except multipart attendance check-in. Responses wrap resources under `data`; list routes also return `{page, limit, total, pages}` under `pagination`. Errors use `{error:{code,message}}`. Lists cap `limit` at 100. All mutating requests require `X-CSRF-Token` obtained from `GET /auth/csrf` for the selected `X-Portal` cookie session.

| Route | Access | Behavior |
| --- | --- | --- |
| `GET /health/live`, `GET /health/ready` | Public | Process liveness; readiness returns 503 when MongoDB is disconnected |
| `GET /auth/setup-status`, `POST /auth/initial-super-admin` | Public, one-time | Status returns only whether setup is required; registration closes after first Super Admin and establishes its Admin session |
| `GET /auth/csrf`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` | Public/current session | Portal-selected login, session identity and logout |
| `GET/PATCH /users/me` | Signed-in user | Own profile |
| `GET/POST/PATCH /users/employees` | Admin role + employees permission | Directory list/create/update |
| `GET/POST /users/accounts`, `PATCH /users/accounts/:id`, `PATCH .../status`, `PATCH .../permissions`, `PUT .../password` | Super Admin | Account management; list includes the Super Admin and ordinary Admin/Staff accounts; account creation accepts only `name`, `email`, `employeeId`, `loginId`, `department`, `designation`, `role`, `status`, `permissions`, and `password`; passwords are hashed; Admin and Staff are the only creatable roles |
| `GET /attendance/mine`, `POST /attendance/check-in`, `POST /attendance/check-out` | Staff | Own attendance, photo/location check-in, one-time same-day checkout |
| `GET /attendance/organization` | Admin role + attendance permission | Organization attendance page of results |
| `GET /attendance/:attendanceId/photo` | Admin role + attendance permission | Authenticated private WebP bytes for that attendance row; no public URL is returned |
| `GET/POST /leaves`, `PATCH /leaves/:id/review` | Staff own; Admin role + leave permission for review | Leave submission/list and approval/rejection |
| `GET/POST /calendar`, `PUT/DELETE /calendar/:id` | Staff published audience read; Admin role + calendar permission for writes | Calendar events |
| `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all` | Signed-in Staff, own records | Notification state |
| `GET /reports/attendance` | Admin role + reports permission | Date-filtered detail, employee options and aggregates |
| `GET/PATCH /settings` | Admin role + settings permission | Own preference settings |
| `GET /dashboard/overview` | Admin role + dashboard permission | Operational totals; no inferred absences |
| `GET /work-reports/mine/today`, `GET /work-reports/mine` | Staff | Today's two updates or paginated personal history |
| `PUT /work-reports/mine/morning`, `PUT /work-reports/mine/evening` | Staff | Create or edit the corresponding message in today's single record |
| `GET /work-reports/admin?date=YYYY-MM-DD` | Admin role + `work-reports` permission; Super Admin | All active staff for the selected date, including rows with missing messages; paginated and optionally searched |

`X-Portal` must be `admin` or `staff`; invalid values return `400 INVALID_PORTAL`. The login body's `portal` must match the header, and role must match that portal. The Admin cookie is `projenius.admin.sid`; Staff cookie is `projenius.staff.sid`. Both are HTTP-only, rolling, eight-hour cookies. Responses never include session secrets or password hashes.

Attendance boundaries use configured `ORG_TIME_ZONE`: before 10:30 = Present; 10:30:00 through 10:35:00 inclusive = Grace Time; after 10:35 = Delayed. Monthly penalty is `floor(delayed count / 2) * 0.5` per user/month. Absence is not computed without schedules.

Daily updates use the configured organization timezone. A unique employee/work-date key prevents duplicate records; submitting a second message of the same type updates that field and timestamp on the existing record. Staff reads and writes are scoped to the authenticated account. Admin date queries include each active linked Staff account and preserve rows for former Staff who already have a saved record. Legacy plan and end-of-day text remains readable from existing records.

`POST /attendance/check-in` accepts a multipart `photo` plus JSON-string `location`. The server verifies the image content, converts it to WebP, stores the optimized bytes privately, and only then creates the attendance row. The DTO exposes `hasPhoto`, not the object key. For stored photos, use the authenticated Admin endpoint above with `X-Portal: admin` and the current Admin session cookie. Old attendance rows without photos return `404 PHOTO_NOT_FOUND`.

Check-in locations retain the original GPS coordinates and may include a reverse-geocoded `location.address`. The configured provider is called server-side; if lookup is unavailable, check-in continues with the original coordinates and an empty address. The default public provider and its rate/privacy constraints are documented in [LOCATION-GEOCODING.md](LOCATION-GEOCODING.md).
