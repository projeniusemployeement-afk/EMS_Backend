# Security checklist

## Implemented controls

- Required Mongo URI and 32-character minimum session secret; no defaults for credentials.
- Portal-specific HTTP-only cookies and independent session namespaces; server-side role and page checks.
- Unknown `X-Portal` rejected, login portal must match request, and production refuses the in-memory session fallback.
- CSRF token required on all mutating API routes; exact-origin credentialed CORS allowlist.
- Helmet, disabled `X-Powered-By`, request body limits, login rate limiter, generic authentication failures.
- Bcrypt password hashes, one-time Super Admin setup guarded by server state and a unique partial index, no public Staff/Admin registration, and password hashes excluded from account DTOs.
- Strict Mongoose schemas, input validators, safe error response handling, duplicate-key mapping, bounded image uploads and signature checks.
- Private GridFS photo access through authenticated API routes; session collection and audit retention TTL.
- Root ignore rules exclude local env files, dependencies, build output, and local photo storage.

## Before production

- Rotate any credential previously pasted into chat, shell history, source, or issue text. Verify current Mongo/Session values directly in a trusted local secret manager; do not paste them here.
- Use a least-privilege MongoDB user, network allowlisting/private connectivity, TLS, managed secret storage, encrypted backups, and monitored connection/backup recovery.
- Decide production origins/domains and cookie site topology; enforce HTTPS, secure cookies, TLS termination and correct proxy trust configuration.
- Disable automatic index creation at runtime and apply reviewed index migrations; check duplicates before unique indexes. Confirm collection names against existing DB and prepare a backed-up data migration before first deployment.
- Define Atlas GridFS photo retention/deletion, backups, access auditing, and incident response; retain upload validation and authenticated photo access.
- Add operational rate limits and monitoring for non-login routes, security alerts, account lockout/recovery and session revocation procedures.
- Review precise GPS/photo collection necessity, user notice/consent, legal retention rules, access controls and audit log sensitivity.
- Add independent backup restore, dependency scanning, penetration test, and browser-to-Mongo production topology checks.

This document records code-level controls and open deployment work; it is not a certification or a claim that the service has been security tested in production.
