# Frontend inventory and backend integration record

Audit date: 2026-10-26. Scope: `Admin-Portal/` and `StaffPortal/` source trees. Both projects use React 18.3.1, Vite 8.3.5, and `@vitejs/plugin-react` 5.x. Their package scripts contain only `dev`, `build`, and `preview`; neither includes a test or lint runner. The installed runtime is Node.js 22.20.0 / npm 10.9.3. No MongoDB URI or session secret is configured in the current process environment.

## Admin Portal inventory

| Route | Feature / data dependencies | Mutations / access |
| --- | --- | --- |
| `/login`, `/home`, `/dashboard` | Demo identity selection; welcome actions; employee, attendance, leave, calendar | Current demo selector is localStorage-based, not authentication. Dashboard reads org demo data. |
| `/employees` | Employee directory, search/filter, details, create/edit form | Create and edit employee profile metadata; intended admin page permission. |
| `/attendance` | Attendance records, employee data, month/employee/department/status filters | Read-only organization attendance; status derived from check-in. Precise location currently appears in admin records. |
| `/leave` | Leave requests and employee names, filters/details | Review pending request as Approved/Rejected, reviewer/date metadata. |
| `/calendar` | Calendar events, date grid, event details/form | Create/edit/delete and publish/unpublish events. Event inputs include title, description, category, priority, start/end date/time, all-day, status, audience. |
| `/reports` | Attendance + employees, date/department/person filters, charts, CSV export | Read-only analytics; export derives status and department labels from current filter. |
| `/profile`, `/settings` | Current local demo account and local settings | Admin can edit profile metadata; settings include week start, email/leave reminders, default time. No identity provider or email service. |
| `/user-access` | Demo accounts and permissions | Super Admin-only create/edit/activate/deactivate admin/staff records, set admin page permissions. Initial password is transient and discarded by demo utility. No password login. |

Admin app state uses `admin-portal-*` localStorage keys for selected demo account, accounts, employees, attendance, leaves, calendar events, settings, and theme. Validators are in `src/data/*DemoData.js` and `src/utils/*`; attendance classification and penalty are in `src/utils/attendanceUtils.js`. Existing demo fixtures are illustrative, date-relative and should not be blindly imported as live organization records. `src/routes/AppRoutes.jsx` performs client-side route checks; server authorization must independently enforce every API operation.

## Staff Portal inventory

| Route | Feature / data dependencies | Mutations / access |
| --- | --- | --- |
| `/login` | Employee identifier/password fields | Current form accepts any non-empty credentials and creates a local profile; demo only. |
| `/`, `/dashboard` | Employee metadata, attendance, leave totals, month filter | Read local attendance and leave state. |
| `/attendance`, `/history`, `/calendar` | Attendance list/history, date/status and leave markers | Read own records; calendar marks recorded attendance/leave dates. |
| `/checkin` | Current local time, camera capture, geolocation, browser permission state | Capture photo and required location; submits local attendance candidate. Need upload service and server validation before production integration. |
| `/checkout` | Same-day attendance record, local clock | Sets checkout once on the existing record. |
| `/leave`, `/leave-history` | Leave type, start/end, reason and local requests | Submit own request and view own local history. No manager approval service in Staff app. |
| `/profile` | Locally stored name/id and optional metadata | Read-only presentation; current login profile has no verified directory attributes. |
| `/support` | Name, email, topic, message form | Client-side validation only; no persistence or send service. |

Staff uses `staff-portal-*` localStorage keys for employee, attendance, leave requests, and theme. `src/portalData.js` normalizes attendance, merges same-day legacy duplicates, computes time-derived status and monthly penalty, and prevents repeated local check-in/checkout. Staff's routing is History API based. Browser geolocation and camera capture do not prove identity or liveness; image bytes must be uploaded to bounded object storage, not a MongoDB document.

## Shared data model and API integration

Implemented collections: `users`, `employees`, `attendance_records`, `leave_requests`, `calendar_events`, `notifications`, and `audit_logs`; `user_sessions` stores the portal sessions. `SupportRequest` remains deferred until a real support inbox exists. `Employee` separates directory records from login accounts; linked Staff rows carry a `userId`. All eight feature schemas now provide explicit names, and Attendance has a unique `(employeeId, workDate)` index. Status remains server-derived from the organization timezone; photo bytes remain outside MongoDB. Audit entries omit password/photo/location payloads.

| API group | Planned operations | Authorization |
| --- | --- | --- |
| `/api/auth` | Setup status, one-time initial Super Admin registration, CSRF token, login, current user, logout | Initial registration closes at server and unique-index level after the first Super Admin; Staff/Admin login remains portal restricted. |
| `/api/users` | Paginated/search list, create, profile update, deactivate, permission update, password reset | Super Admin creates/accounts/resets/permissions. Regular Admin access additionally requires page and action scope. Staff read/update own allowed profile fields only. |
| `/api/attendance` | Own/org list with filters, check-in, same-day checkout, report summary | Staff own records only. Admin requires attendance/reports permission. Server derives status and enforces unique work date. Location returned only to authorized scope. |
| `/api/leaves` | Own/org list, submit, review | Staff submit/view own; authorized Admin reviews; owner cannot approve own. |
| `/api/calendar` | Read audience-scoped published content; admin CRUD and publish | Staff sees published content for their audience. Admin mutation requires relevant page permission; org-wide publish guarded. |
| `/api/notifications` | List own, mark own read | Authenticated owner only. |
| `/api/reports` | Filtered summaries/data for current authorized scope | Admin reports permission; no fabricated absences. |
| `/api/health` | Liveness/readiness without secrets | Public liveness; readiness reports DB availability only. |

Common controls include request validation, pagination, duplicate-key mapping, central errors, restricted CORS, Helmet, bounded request sizes, rate-limited login, HTTP-only sessions with CSRF tokens, and server-side role/page checks. Production session storage fails closed if Mongo is not connected. Bootstrap is CLI-only, hashes the initial password, and refuses if a Super Admin exists.

## Calculations, data migration, and integration decisions

- Classification is `< 10:30:00` Present; `10:30:00â€“10:35:00` inclusive Grace Time; after `10:35:00` Delayed. Monthly penalty is `floor(delayedCount / 2) * 0.5` per employee/month. Server owns the calculation.
- No schedule model exists. Missing check-ins must not be treated as absence. Add absent/schedule calculations only after a work calendar and exception model are agreed.
- Existing Admin and Staff browser data are separate, mutable demos with inconsistent field shapes (`checkIn/checkOut` vs `checkin/checkout`). No automatic destructive cleanup or migration is safe. Preserve current browser data and provide an explicit, validated import path only after confirming which dataset is authoritative and how employee IDs map.
- Existing admin demo users are not credentials. First Super Admin and all real users must be bootstrapped/created with backend hashes; no demo password is promoted.
- Existing camera flow requires photo and GPS locally. Production needs configured object storage, retention policy, consent/notice, size/type limits, and a decision on whether GPS is required for all staff or only selected work modes. Liveness cannot be guaranteed by the browser alone.
- Staff notifications are connected, support is local validation only, Admin settings email toggles have no mail service, and Admin profile is local-only. Backend integration can make records durable but cannot deliver email/support workflows without external services.
- Session cookie deployment needs frontends/backend to share a suitable site or an explicitly configured HTTPS cross-site cookie plus CSRF protection. Localhost uses configured Vite origins. Production domains and timezone remain deployment choices.
- No Atlas URI, cloud file storage, SMTP/support destination, or production origins were supplied. Keep placeholders and implement/test database-independent logic; do not claim connectivity, upload, mail delivery, or credential delivery.

## Current audit limitations

This is a source and state-flow audit. No interactive browser matrix, real camera/GPS permission scenario, MongoDB connection, or third-party delivery integration has been tested yet. Existing frontend builds were confirmed in the preceding task, but must be run again after API integration.
