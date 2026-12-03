# Photo storage with MongoDB Atlas GridFS

## Architecture

Attendance and employee profile images use the application's existing Mongoose connection to MongoDB Atlas. `GridFSBucket` stores private image bytes in the `projenius_photos.files` and `projenius_photos.chunks` collections in the same database selected by `MONGODB_URI`; no second connection or external object-storage account is used. These collections have no public URL or public ACL. Access is only through authenticated API routes.

The Staff Portal uploads an image to `POST /api/attendance/check-in`. Sharp accepts single-frame JPEG, PNG, and WebP input, rejects corrupt/unsupported images and sources above 40 megapixels, applies orientation, resizes within 1280x1280 without enlarging, converts to WebP at quality 82, and drops EXIF/GPS metadata by re-encoding. The original upload is not persisted. The optimized bytes go to GridFS; the attendance record stores the GridFS ObjectId plus WebP type, size, dimensions, and upload time. If writing the attendance record fails, the newly uploaded GridFS file is deleted. The existing unique employee/date index still prevents duplicate check-ins.

Profile photos use the same processor and GridFS bucket. A failed user-document write cleans up the new GridFS file; after a successful replacement or deletion, the old GridFS file is removed. The Admin photo retrieval route retains its Admin session, role, and `attendance` permission checks. Staff cannot access it. Employee profile images remain behind the existing authenticated Admin employee-permission route; a user can access their own profile photo through their authenticated profile route. Responses return private bytes with `private, no-store` and `nosniff`; no GridFS IDs or public URLs are returned to clients.

## Configuration

The GridFS bucket name is fixed in the application as `projenius_photos`. Both local and production environments use the same adapter and the same `MONGODB_URI` connection. Keep the MongoDB Atlas network access list and database user scoped to the backend. Back up the database, including both GridFS collections, and apply the organization's approved photo retention and deletion policy.

Required startup secrets remain `MONGODB_URI` and `SESSION_SECRET` (at least 32 characters). Existing application settings such as `CLIENT_ORIGINS`, `ORG_TIME_ZONE`, cookie settings, reverse-geocoder settings, and `MAX_PHOTO_SIZE_MB` continue to apply. There is no photo bucket, S3, R2, or local-disk storage configuration.

### Render environment changes

In Render, remove `PHOTO_STORAGE_PROVIDER`, `PHOTO_STORAGE_BUCKET`, `PHOTO_STORAGE_ENDPOINT`, `PHOTO_STORAGE_REGION`, `PHOTO_STORAGE_ACCESS_KEY_ID`, `PHOTO_STORAGE_SECRET_ACCESS_KEY`, and `PHOTO_STORAGE_DIR` if present. Do not add a replacement photo-storage secret. Keep `MONGODB_URI`, `SESSION_SECRET`, `CLIENT_ORIGINS`, `ORG_TIME_ZONE`, and the existing cookie settings; `MAX_PHOTO_SIZE_MB` remains optional (default 8). Ensure the Atlas database user can read/write the application database and that Render's outbound service can reach Atlas. No Mongo credentials are printed by the application.

## Existing photo migration

The application does not automatically migrate local files, old object-store objects, or database references. Existing attendance records and users can still contain legacy `photoStorageKey` / `profilePhotoStorageKey` values that are paths or object-store keys rather than 24-character GridFS IDs. Such photos cannot be retrieved by the GridFS adapter after the change. Before deploying this version against a database with existing photos, inventory and back up the current files, records, and any old private bucket, then prepare and review a one-time migration that copies each image into GridFS and updates the corresponding reference while preserving the existing metadata. Do not delete old files or bucket objects until migrated records have been verified and a retention/rollback plan is approved.

This workspace contains five local files under `backend/storage/photos` (three attendance photos and two profile photos, 65,324 bytes total). They were not altered. They require migration if they correspond to active local database records. The connected Atlas records and any external bucket contents were not queried, so their presence and counts remain unknown.

## Render deployment

1. Deploy this backend repository with `npm start` and a supported Node.js 22+ runtime.
2. Configure `MONGODB_URI`, `SESSION_SECRET`, exact frontend origins in `CLIENT_ORIGINS`, `ORG_TIME_ZONE`, and the application's cookie settings in Render. No S3/R2 variables are needed.
3. Confirm the Atlas network access configuration permits the Render service, and make sure Atlas storage/backup capacity accounts for the GridFS collections.
4. Check `/api/health/live` and `/api/health/ready`, then exercise authenticated attendance upload/retrieval and profile-photo upload/retrieval in the deployed app. Readiness checks MongoDB connectivity; it does not perform a GridFS write.

## Verification limits

Automated tests cover image decoding/conversion, metadata stripping, size limits, GridFS adapter behavior with a test bucket, configuration, and route access controls. They do not prove a live Atlas/GridFS upload, migration of prior photos, Render networking, backups/retention, deployed cookies/CORS, or the complete browser camera-to-Admin flow. Validate a representative upload and retrieval in a backed-up staging Atlas database before production cutover.
