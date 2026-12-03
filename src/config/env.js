import "dotenv/config";

function required(name, value) {
  if (!value?.trim()) throw new Error(`Missing required environment variable: ${name}`);
  return value.trim();
}

export function loadConfig(env = process.env, { requireSecrets = true } = {}) {
  const nodeEnv = env.NODE_ENV || "development";
  const port = Number(env.PORT || 5000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 to 65535.");
  const origins = (env.CLIENT_ORIGINS || "http://localhost:5173,http://localhost:5174")
    .split(",").map(origin => origin.trim()).filter(Boolean);
  if (!origins.length || origins.some(origin => !/^https?:\/\//.test(origin))) throw new Error("CLIENT_ORIGINS must contain valid http(s) origins.");
  const timeZone = env.ORG_TIME_ZONE || "Asia/Kolkata";
  try { new Intl.DateTimeFormat("en", { timeZone }).format(new Date()); } catch { throw new Error("ORG_TIME_ZONE must be a valid IANA timezone."); }
  const sameSite = (env.COOKIE_SAME_SITE || "lax").toLowerCase();
  if (!new Set(["strict", "lax", "none"]).has(sameSite)) throw new Error("COOKIE_SAME_SITE must be strict, lax, or none.");
  if (sameSite === "none" && nodeEnv === "production" && env.COOKIE_SECURE !== "true") throw new Error("COOKIE_SAME_SITE=none requires COOKIE_SECURE=true in production.");
  const maxPhotoSizeMb = Number(env.MAX_PHOTO_SIZE_MB || 8);
  if (!Number.isInteger(maxPhotoSizeMb) || maxPhotoSizeMb < 1 || maxPhotoSizeMb > 20) throw new Error("MAX_PHOTO_SIZE_MB must be an integer from 1 to 20.");
  const reverseGeocoderUrl = env.REVERSE_GEOCODER_URL || "https://nominatim.openstreetmap.org/reverse";
  try {
    const geocoderProtocol = new URL(reverseGeocoderUrl).protocol;
    if (geocoderProtocol !== "https:" && !(nodeEnv !== "production" && geocoderProtocol === "http:")) throw new Error();
  } catch { throw new Error("REVERSE_GEOCODER_URL must be HTTPS in production and a valid HTTP(S) URL elsewhere."); }
  const reverseGeocoderUserAgent = env.REVERSE_GEOCODER_USER_AGENT || "ProJeniusStaffPortal/1.0";
  const config = { nodeEnv, port, origins, timeZone, sameSite, secureCookie: nodeEnv === "production" || env.COOKIE_SECURE === "true", reverseGeocoderUrl, reverseGeocoderUserAgent, maxPhotoSizeBytes: maxPhotoSizeMb * 1024 * 1024 };
  if (requireSecrets) {
    config.mongoUri = required("MONGODB_URI", env.MONGODB_URI);
    config.sessionSecret = required("SESSION_SECRET", env.SESSION_SECRET);
    if (config.sessionSecret.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters.");
  }
  return config;
}
