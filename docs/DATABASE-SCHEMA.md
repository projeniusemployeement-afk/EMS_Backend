# Database schema and collections

The database name is selected by `MONGODB_URI`; the application does not pick an organization database or provision MongoDB Atlas. Models use explicit collection names, listed below. IDs are Mongo ObjectIds unless noted.

| Collection | Purpose and key fields | Indexes / relationships |
| --- | --- | --- |
| `users` | Login identity, role, normalized login ID, optional employee ID, profile, status, bcrypt hash, page permissions, preferences and session version | Unique login ID; unique sparse employee ID; role/status/department query index |
| `employees` | Directory fields, employee/admin ID, contact, department/designation/status, optional linked user ID | Unique employee ID; unique sparse user ID; department/status/name index |
| `attendance_records` | User ID, organization-local work date, UTC instants and local check-in/out times, server-calculated status, optional private GridFS file ObjectId and WebP MIME/size/dimension/upload-time metadata, submitted GPS coordinates and optional reverse-geocoded address | Unique `(employeeId, workDate)`; workDate/status query |
| `leave_requests` | User ID, type, dates, days, reason, review status and reviewer/time | Employee/createdAt query index |
| `calendar_events` | Dates/times, all-day, audience, publication status, category/priority, creator | Status/startDate/endDate query |
| `notifications` | Owning user, content/kind, read time | Employee/createdAt query |
| `daily_work_reports` | One employee/work-date record with a morning message/time and evening message/time | Unique `(employeeId, workDate)`; work-date index |
| `audit_logs` | Actor, action, resource, bounded details, occurrence time | Actor/time query; TTL expires after 730 days |
| `user_sessions` | `express-session` data for Admin and Staff cookies, with eight-hour TTL | Managed by `connect-mongo`; collection name is explicit |

The configured session TTL is rolling at eight hours. Audit retention is 730 days. Notification and leave retention have no automatic deletion policy. Photo bytes are stored in the private `projenius_photos.files` and `projenius_photos.chunks` GridFS collections in the same MongoDB database; attendance and user records store GridFS file IDs and image metadata. Back up and set retention for the GridFS collections with the rest of Atlas. Existing `announcements` collection records are left untouched; archive or remove them separately only after reviewing retention requirements and taking a backup.

## Index rollout and existing data

The schema definitions state intended indexes; code changes do not guarantee existing deployments have applied them. The current local connector enables Mongoose `autoIndex`, which is convenient for development but should be explicitly controlled for production. Audit existing index names and duplicates before applying changes. Unique attendance index creation will fail if duplicate employee/date rows exist. No migration, reset, `syncIndexes()`, Atlas request, or data deletion was run. Back up and inspect the target database, reconcile collection-name changes, and use an approved migration that preserves records and validates unique keys.

IDs in `employees` and `users` are separate: only a linked Staff login has `employees.userId`. Attendance, leave, notifications and daily work updates reference `users`; the Admin report resolves that ID through the employee directory. Existing standalone employee rows without a login can remain directory-only. Legacy daily work report fields remain in stored Mongo documents and their morning objective and end-of-day summary are surfaced as the two updates when new fields are absent. No update migration or deletion of old task data runs automatically. Existing attendance/profile-photo references may point to local files or an old external object store and must be copied into GridFS with references updated before relying on them; no automatic photo migration runs. A reverse-geocoded address is an optional addition to the original latitude/longitude, never a replacement.

No schedule or work-calendar model exists. Missing attendance cannot be interpreted as absence. Location values are client supplied and do not prove physical presence. No credential, photo bytes or password hash is returned from public DTOs.
