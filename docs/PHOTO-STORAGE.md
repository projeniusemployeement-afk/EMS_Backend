# Attendance photo storage and deployment

## Architecture

The Staff Portal sends its captured JPEG as a bounded multipart upload to `POST /api/attendance/check-in`. The API uses Sharp to inspect the actual image bytes, accepts single-frame JPEG/PNG/WebP only, rejects invalid or corrupted images and images exceeding the 40-megapixel processing limit, applies orientation, resizes within 1280x1280 without enlarging, and converts to WebP at quality 82. Re-encoding drops EXIF/GPS metadata. The optimized buffer is put in private object storage under a UUID key before the attendance row is created. The original upload is not persisted. The attendance record stores the key, `image/webp`, output size/dimensions, and upload time; it does not store image bytes or a public URL.

If storage fails, no attendance record is created. If the database write fails after upload, the API attempts to delete the new object. The attendance unique employee/date index still prevents duplicates. Existing attendance rows without photo metadata remain valid. Admin photo retrieval uses `GET /api/attendance/:attendanceId/photo`, the independent Admin session, role checks, and the existing `attendance` page permission. Bytes are served with `image/webp`, `private, no-store`, and `nosniff`; the browser receives no bucket URL or key. Staff cannot use this endpoint.

## Provider choice

The adapter speaks the S3 API and is compatible with Cloudflare R2 or AWS S3. Cloudflare R2 is the documented default choice for this Render deployment because it provides durable object storage outside Render's ephemeral filesystem and offers an S3-compatible API. No R2 account, bucket, or credentials are configured by this code change. AWS S3 can be used with the same adapter by setting an AWS regional endpoint and region.

Keep the bucket private: do not enable public access, custom public domains, or public object ACLs. Create a narrowly scoped bucket access key with object read/write/delete permissions for this bucket only. Configure lifecycle/retention and backups to match the organization's approved attendance-photo retention policy. The application currently has no photo deletion UI or automatic retention job.

## Required backend environment variables

All are backend-only; never add them to either Vite app or any `VITE_*` setting.

| Variable | Required for object storage | Description |
| --- | --- | --- |
| `PHOTO_STORAGE_PROVIDER` | Yes in production | Set to `s3`. It defaults to `local` in non-production and `s3` in production. |
| `PHOTO_STORAGE_BUCKET` | Yes | Private bucket name. |
| `PHOTO_STORAGE_ENDPOINT` | Yes | HTTPS S3 endpoint, e.g. `https://<account-id>.r2.cloudflarestorage.com` for R2. |
| `PHOTO_STORAGE_REGION` | Yes | `auto` for R2; AWS region such as `us-east-1` for AWS S3. |
| `PHOTO_STORAGE_ACCESS_KEY_ID` | Yes | Bucket-scoped S3-compatible access key ID. |
| `PHOTO_STORAGE_SECRET_ACCESS_KEY` | Yes | Matching secret access key. |
| `MAX_PHOTO_SIZE_MB` | Yes | Multipart upload limit, integer 1-20; default 8. Processing also caps source images at 40 megapixels and output dimensions at 1280x1280. |

`PHOTO_STORAGE_DIR` is used only by the private local development adapter. Never use Render's ephemeral local disk as production storage. Existing required backend variables remain: `MONGODB_URI`, `SESSION_SECRET`, `CLIENT_ORIGINS`, `ORG_TIME_ZONE`, `COOKIE_SAME_SITE`, and `COOKIE_SECURE` as documented in the backend README.

## Cloudflare R2 setup

1. In Cloudflare, create an R2 bucket for attendance images and keep public access disabled.
2. Create an R2 API token limited to this bucket with object read, write, and delete permissions. Record the access key ID and secret once; keep them in a password manager.
3. Copy the account's S3 API endpoint. It has the form `https://<account-id>.r2.cloudflarestorage.com`; do not use an `r2.dev` public URL.
4. Set the variables above in this repository's local `.env` for testing (`PHOTO_STORAGE_PROVIDER=s3`, region `auto`). Do not commit `.env`.
5. Start the backend and verify a real upload and authenticated retrieval before deployment. Do not report this storage as verified until that test completes.

For AWS S3, create a private bucket, keep Block Public Access enabled, create a least-privilege IAM identity scoped to that bucket, set its HTTPS endpoint and actual region, then set the same variables. Do not place access credentials in frontend environment variables.

## Render backend deployment

1. Deploy this repository root as the Render service root. Use a supported Node.js 22+ runtime.
2. Set `MONGODB_URI`, a strong `SESSION_SECRET`, the exact `CLIENT_ORIGINS`, `ORG_TIME_ZONE`, `COOKIE_SECURE=true`, and the photo-storage variables in Render's secret environment settings. Set `PHOTO_STORAGE_PROVIDER=s3`; do not set `PHOTO_STORAGE_DIR` as durable storage.
3. Set `COOKIE_SAME_SITE=lax` when the portals and API use custom subdomains of the same registrable domain (for example `staff.example.com`, `admin.example.com`, and `api.example.com`). If using unrelated Vercel and Render hostnames, cross-site cookie restrictions may prevent login from working even with `SameSite=None`; use a same-site custom domain/reverse proxy for production rather than relying on third-party cookies.
4. Deploy and check `/api/health/live` and `/api/health/ready`. The readiness route checks MongoDB, not object storage. Exercise an authenticated photo upload and view before launch; the project has no configured production bucket to test automatically.
5. Back up MongoDB and the object bucket, configure access logging/alerts, and approve retention/deletion policy. A Render restart/redeploy should not affect object availability because bytes are in the bucket.

## Vercel frontend deployment

1. Deploy the separate Admin and Staff frontend repositories as Vercel projects, using each repository root as its project root.
2. Set `VITE_API_BASE_URL=https://api.example.com/api` (the deployed Render API or its custom same-site domain) in both projects, then redeploy each frontend.
3. Add the exact HTTPS frontend origins to backend `CLIENT_ORIGINS`. The API uses credentialed CORS and separate Admin/Staff HTTP-only cookies; do not try to fetch an object-storage URL directly from the browser.
4. Use a same-site custom domain arrangement for reliable cookies. Set `SameSite=None` and secure cookies only when a genuinely cross-site setup is unavoidable and tested in the target browsers; browser third-party-cookie blocking can still prevent sessions.

## Verification limits

The automated tests verify image decoding/conversion, metadata removal behavior, sizing, local storage handling, configuration validation and API-level controls that do not need MongoDB. They cannot prove the user's external R2/AWS bucket, Render persistence, Atlas writes, deployed CORS/cookies, or the exact camera-to-Admin end-to-end flow. Measure compression against representative real camera images before asserting a storage-reduction percentage; results vary with input format and content.
