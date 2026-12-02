# Backend architecture

## Runtime composition

`src/server.js` loads validated process configuration, connects MongoDB, constructs the Express app, and owns process lifecycle. `src/app.js` composes security headers and body limits, credentialed CORS, portal-separated session middleware, CSRF enforcement, the API route registry, and centralized 404/error handling. `src/routes/index.js` is the single API module registry. It preserves the existing unversioned `/api/...` paths consumed by both portals.

Feature code belongs under `src/modules/<feature>/`: routes adapt HTTP to feature controllers; controllers map validated requests and response status; services own persistence and business operations; models declare schemas and explicit collection names; validation files hold feature request checks. Shared cross-feature concerns live under `src/shared/` (`constants`, `errors`, `middleware`, `utils`). Runtime configuration lives under `src/config/`. Health endpoints are small infrastructure routes in the central registry rather than a separate domain module.

```text
src/
  app.js
  server.js
  routes/index.js
  config/{database,cors,env,security,session}.js
  modules/{attendance,audit-logs,auth,calendar,dashboard,employees,leaves,notifications,reports,settings,users}/
  shared/{constants,errors,middleware,utils}/
  scripts/bootstrapSuperAdmin.js
```

`X-Portal: admin|staff` selects one of the two cookie names. An unknown value returns `400`; omitted header is treated as Admin for compatibility with same-origin operational health/older clients. Authentication and role/page checks remain server-side. Staff sessions never authenticate Admin roles and vice versa. Mutating `/api` calls require the selected session's CSRF token.

## Feature boundaries

- `auth`: setup status, one-time initial Super Admin registration, CSRF token, login, current session, logout and portal matching.
- `users`: user account, own profile, Super Admin account/permission/status/password actions.
- `employees`: employee directory CRUD under the compatible `/api/users/employees` resource path.
- `attendance`: own/organization reads, date validation, one-record-per-day check-in, one-time checkout and private photo storage.
- `leaves`: submit/list/review and employee notification side effect.
- `calendar`: publication and audience workflow.
- `notifications`: owner-scoped list and read state.
- `dashboard`, `reports`, `settings`: separate query/summary and preference services.
- `audit-logs`: append-only sensitive-operation audit writer and TTL policy.
- `health`: liveness/readiness endpoints are registered before feature routes and do not expose connection strings.

## Persistence behavior

The API does not import either frontend's demo fixtures, migrate browser storage, seed a database, or drop collections. A Super Admin can be created once from the UI while none exists, or by the CLI bootstrap script. A unique partial role index makes the one-Super-Admin rule atomic across concurrent creation requests. Mongoose `autoIndex` is enabled by default in the current local connector; before production, review index rollout/performance and apply indexes through an approved deployment process. Existing data may currently reside in Mongoose's former pluralized collection names (for example `attendances`, `leaverequests`, or `audits`). Explicit collection names and the new unique role index must be compared against the target DB before deploying; back up and validate duplicate roles before applying.

The Admin reports endpoint returns a matching date-range dataset to preserve the current client contract. Apply a maximum range and server-side aggregation/pagination before use with large attendance histories.
