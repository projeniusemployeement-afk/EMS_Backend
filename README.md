# ProJenius shared backend

Node.js 22 / Express 5 API for the separate Admin Portal and Staff Portal. It uses MongoDB/Mongoose, bcrypt hashes, independent HTTP-only portal sessions, server-side role/page checks, CSRF protection, exact-origin credentialed CORS, login rate limiting, Helmet, bounded requests, Sharp WebP photo optimization, and private attendance photo storage.

## Quick start

1. Use Node.js 22 or newer, npm and a reachable MongoDB deployment.
2. Copy `.env.example` to `.env`. The file is ignored by Git; do not put secrets in either Vite project or any `VITE_*` variable.
3. Set `MONGODB_URI` and a random `SESSION_SECRET` (at least 32 characters) in `.env`. Set exact frontend origins in `CLIENT_ORIGINS`; defaults are `http://localhost:5173,http://localhost:5174`. Set `ORG_TIME_ZONE` to the organization's IANA timezone. `MAX_PHOTO_SIZE_MB` supports 1â€“20 MB (default 8).
4. Run `npm ci` and `npm test` from this repository root.
5. Run `npm start`. Startup refuses missing secrets and listens on `0.0.0.0` at `PORT` (default `5000`). `/api/health/live` checks process liveness; `/api/health/ready` requires MongoDB.
6. Clone the separate `EMS_Admin_Frontend` and `EMS_Staff_Frontend` repositories and start each with `npm run dev` from its own repository root.
7. For a new database, open `http://localhost:5173/initial-setup` (or choose the first-time setup link on Admin sign in) and create the first Super Admin. The link is shown only when setup status is open; the API closes registration after the first account.

See [SETUP-GUIDE.md](docs/SETUP-GUIDE.md) for configuration and deployment details.

## Render preparation

Use `npm start` as the Render start command. Set `PORT` through the platform when required; the server binds to `0.0.0.0`. Set the health-check path to `/api/health/live`. Configure `MONGODB_URI`, a random `SESSION_SECRET` of at least 32 characters, exact deployed frontend origins in `CLIENT_ORIGINS`, and `ORG_TIME_ZONE`. For production photos, configure private S3-compatible storage with `PHOTO_STORAGE_PROVIDER=s3`, `PHOTO_STORAGE_BUCKET`, `PHOTO_STORAGE_ENDPOINT`, `PHOTO_STORAGE_REGION`, `PHOTO_STORAGE_ACCESS_KEY_ID`, and `PHOTO_STORAGE_SECRET_ACCESS_KEY`. For HTTPS frontends on a different site, use `COOKIE_SAME_SITE=none` and `COOKIE_SECURE=true`. Do not commit these values. This is deployment preparation only; no service or database is configured here.

## Bootstrap Super Admin

The one-time Admin Portal setup form is available at `/initial-setup`; the server accepts `POST /api/auth/initial-super-admin` only while there is no Super Admin. The database has a unique partial index that permits at most one Super Admin, including under concurrent requests. Setup status is `GET /api/auth/setup-status`; it returns only `setupRequired`. The endpoint also rejects client-supplied role or permissions, hashes the password and creates an authenticated Admin session.

An operator can alternatively bootstrap before starting the UI. Set `BOOTSTRAP_NAME`, `BOOTSTRAP_LOGIN_ID`, `BOOTSTRAP_EMPLOYEE_ID`, `BOOTSTRAP_EMAIL`, and `BOOTSTRAP_PASSWORD` in the process invoking `npm run bootstrap:admin`. The script hashes the password, creates the first Super Admin without an Employee row, refuses if a Super Admin already exists, and prints no credential. Clear the password from the process environment afterward. No default credential is supplied.

Only the Super Admin can create Admin and Staff accounts, change permissions or reset passwords. Reset changes the hash and increments session version. Secure credential delivery is not implemented.

## API and architecture

All current frontend-compatible paths are kept under `/api`: `auth`, `users`, `users/employees`, `attendance`, `leaves`, `calendar`, `notifications`, `reports`, `settings`, `dashboard`, `work-reports`, and `health`. `X-Portal: admin|staff` chooses the independent cookie session; invalid values are rejected. Mutations require the selected session's `X-CSRF-Token` from `/api/auth/csrf` or login response. Cookies are named `projenius.admin.sid` and `projenius.staff.sid`, HTTP-only with eight-hour rolling expiry. Mongo session collection is `user_sessions`.

Features are organized under `src/modules/<feature>`; shared middleware/utilities/constants are under `src/shared`, runtime configuration under `src/config`, and API registration under `src/routes/index.js`. Model collections are explicitly named: `users`, `employees`, `attendance_records`, `leave_requests`, `calendar_events`, `notifications`, `daily_work_reports`, and `audit_logs`. Daily updates are unique per linked staff account and organization date, with one morning and one evening message. Existing legacy work-report text remains readable; no automatic deletion or migration of task data runs. Read [BACKEND-ARCHITECTURE.md](docs/BACKEND-ARCHITECTURE.md), [DATABASE-SCHEMA.md](docs/DATABASE-SCHEMA.md), and [API-REFERENCE.md](docs/API-REFERENCE.md).

## Attendance rules

Before 10:30 AM is Present. 10:30:00â€“10:35:00 AM inclusive is Grace Time. Later check-ins are Delayed. Monthly penalty is `Math.floor(delayedArrivals / 2) * 0.5` per employee and month. The API applies the organization timezone, enforces one row per employee/work date, and allows same-day checkout once. Missing attendance is not an absence because no schedule model exists.

## Tests and limitations

`npm test` runs database-independent calculations, validation, schema, route registry, health, CSRF, and portal-session tests. The current report endpoint returns a date-range result set for client-side filtering; limit requests and move aggregation/pagination server side before large-scale use.

No live MongoDB/Atlas connection, database migration, backup/index rollout, browser E2E, production object storage, SMTP, support inbox, secure credential delivery, or production security assessment has been performed. Explicit collection names can differ from legacy Mongoose pluralized collections: inspect and back up the target database, then make a reviewed data/index migration before deploying. No automatic migration or reset runs.

Attendance images are decoded and checked by Sharp, limited to 40 megapixels, auto-oriented, resized within 1280x1280, re-encoded as WebP at quality 82 (metadata is not copied), and uploaded under a unique private object key. Mongo stores the key and WebP metadata, not image bytes. Admin photo retrieval requires an Admin session, an `admin` or `super_admin` role, and the `attendance` permission; it returns bytes without exposing the object key or a public URL. Existing records without a photo remain valid. Local filesystem storage is only a development adapter. Production uses an S3-compatible private bucket through Cloudflare R2 or AWS S3; configure bucket privacy, lifecycle/retention, backups, access auditing and deletion policy before launch. See [photo storage and deployment setup](docs/PHOTO-STORAGE.md). Browser GPS and camera capture can be spoofed and do not prove liveness or physical presence. Support currently has no destination, email preferences have no email provider, and password delivery is absent.

Attendance coordinates are reverse-geocoded by the backend and remain stored unchanged alongside the formatted address. The default lookup sends staff coordinates to the public OpenStreetMap Nominatim service; users are informed at check-in, and the UI includes OpenStreetMap attribution. Nominatim requires low-volume, cached requests at no more than one request per second. Keep a single backend instance on this public endpoint or configure a self-hosted/appropriately sized provider before scaling. See [location geocoding setup and limits](docs/LOCATION-GEOCODING.md).

Protect Mongo credentials, session secret, bootstrap environment values, photo storage and backups. Rotate any credentials previously exposed in chat or shell history. `.env.example` contains blank placeholders only. See [SECURITY-CHECKLIST.md](docs/SECURITY-CHECKLIST.md).
