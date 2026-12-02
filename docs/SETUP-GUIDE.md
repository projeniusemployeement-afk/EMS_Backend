# Local setup

## Prerequisites

- Node.js 22 or newer and npm.
- A MongoDB Atlas cluster or compatible MongoDB instance reachable from this machine.
- Exact local/production frontend origins for credentialed CORS.

## Configure and run

1. From this repository root, copy `.env.example` to `.env`. The repository `.gitignore` excludes `.env*` except `.env.example`.
2. Set `MONGODB_URI` and a generated 48-byte `SESSION_SECRET` in `.env`. Keep both values out of frontend variables and terminal logs. URL-encode special characters in Mongo passwords.
3. Set `CLIENT_ORIGINS`, `ORG_TIME_ZONE`, `COOKIE_SAME_SITE`, `COOKIE_SECURE`, `PHOTO_STORAGE_PROVIDER`, the S3-compatible storage variables, and `MAX_PHOTO_SIZE_MB` for the environment. Production uses a private durable bucket; local disk is development-only. See [PHOTO-STORAGE.md](PHOTO-STORAGE.md) for required settings and deployment steps.
4. Install and verify: `npm ci`, `npm test`.
5. Start the API with `npm start`. Do not run it before database and session secrets are configured. Readiness is `GET /api/health/ready`.
6. Clone the Admin and Staff frontend repositories separately and run `npm run dev` in each. Set `VITE_API_BASE_URL=http://localhost:5000/api` in each frontend's local `.env.local`. The backend must allow both exact origins.
7. With a new database, visit `http://localhost:5173/initial-setup` or use the first-time link on Admin sign-in. Create the initial Super Admin. The form registers only while no Super Admin exists; after that, the database unique index and server state reject public setup permanently.

## Bootstrap first Super Admin

For non-UI provisioning, set `BOOTSTRAP_NAME`, `BOOTSTRAP_LOGIN_ID`, `BOOTSTRAP_EMPLOYEE_ID`, `BOOTSTRAP_EMAIL`, and `BOOTSTRAP_PASSWORD` in the command process, then run `npm run bootstrap:admin` from this repository root. It refuses if a Super Admin already exists, stores only a bcrypt hash, does not create an Employee directory row, and emits no credential. Remove the bootstrap password from the environment immediately after use. A password reset or initial credential delivery service is not included.

## Deployment notes

The backend must connect to MongoDB before creating the app, so production session storage uses `user_sessions` in MongoDB. If the DB disconnects in production, session requests fail closed. Never expose photo storage publicly. Configure a private durable bucket, backup/retention and deletion process before production. Before deploying collection/index changes, back up and compare current collection names and index state; no automatic data migration happens.

The Admin report API currently returns a whole matching date-range dataset to support current client-side filtering. Limit range and implement paginated aggregation before large-scale use. No absence model, schedule model, email delivery, support inbox, password delivery, or cross-portal automatic credential transfer exists.
