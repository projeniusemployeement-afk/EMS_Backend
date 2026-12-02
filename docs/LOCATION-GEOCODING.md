# Attendance location labels

## Address resolution and coordinate preservation

At check-in, the backend sends the validated latitude and longitude to the configured Nominatim-compatible reverse-geocoding endpoint. It formats the returned components as locality/neighbourhood, city, district when distinct, state, and country; empty values, literal `null`/`undefined`, and duplicate components are removed. When a locality is missing, the best returned structured address is used. The original numeric latitude, longitude, accuracy, and capture time remain on the attendance record; the formatted address is an additional field, not a replacement.

If the provider has no result, times out, or is unavailable, check-in still proceeds and the portals show the saved GPS coordinates as the best available location. Historical attendance records without an address retain their coordinates and display them; this change does not run a backfill job over historical data.

## Default provider and privacy

The default endpoint is the public OpenStreetMap Nominatim reverse API. This means staff check-in coordinates are sent from the backend to that external service for address lookup. The Staff check-in page tells users this. To keep coordinates inside your infrastructure, configure a compatible self-hosted Nominatim endpoint or another service exposing the same reverse response format.

The Nominatim usage policy requires an identifying User-Agent, attribution, caching, moderate end-user-triggered usage, and an absolute maximum of one request per second per application. This implementation uses an app-specific User-Agent, displays OpenStreetMap attribution, caches successful coordinate lookups in process memory for 30 days (up to 2,000 entries), and serializes requests with at least 1.1 seconds between them. The completed address is persisted on the attendance record. Since throttling and cache are process-local, keep a single backend instance when using the public Nominatim endpoint. For multiple instances or higher volume, configure a provider or self-hosted service sized for the deployment; do not horizontally scale public Nominatim requests.

Nominatim returns the nearest suitable OpenStreetMap object, not a mathematically exact address for every coordinate. The result can be missing or may correspond to a nearby object. The raw coordinates remain the authoritative capture and are preserved for review. Displayed data attribution: © OpenStreetMap contributors, licensed under ODbL. See the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) and [reverse API reference](https://nominatim.org/release-docs/latest/api/Reverse/).

## Configuration

Optional backend environment variables (backend only):

| Variable | Default | Purpose |
| --- | --- | --- |
| `REVERSE_GEOCODER_URL` | `https://nominatim.openstreetmap.org/reverse` | HTTPS URL for a Nominatim-compatible reverse endpoint. Production requires HTTPS. |
| `REVERSE_GEOCODER_USER_AGENT` | `ProJeniusStaffPortal/1.0` | Identifies the application to the provider; keep it specific and update it if the product identity changes. |

Set these in `backend/.env` locally or Render's backend environment settings. Never add geocoder configuration or credentials to Vite `VITE_*` values. There are no geocoder credentials in the default public Nominatim integration. A custom provider may require private backend-only credentials; extend backend configuration rather than placing them in a frontend.
