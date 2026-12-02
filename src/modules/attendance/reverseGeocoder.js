const DEFAULT_ENDPOINT = "https://nominatim.openstreetmap.org/reverse";
const MIN_REQUEST_INTERVAL_MS = 1100;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 2000;
const addressCache = new Map();
let requestQueue = Promise.resolve();
let nextRequestAt = 0;

function usablePart(value) {
  if (typeof value !== "string") return "";
  const normalized = value.trim();
  return !normalized || /^(null|undefined)$/i.test(normalized) ? "" : normalized;
}

function uniqueParts(values) {
  const seen = new Set();
  return values.map(usablePart).filter(value => {
    if (!value) return false;
    const key = value.toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function formatReverseGeocodeAddress(address, displayName = "") {
  if (!address || typeof address !== "object" || Array.isArray(address)) return uniqueParts(String(displayName).split(",")).join(", ");
  const pick = (...keys) => keys.map(key => usablePart(address[key])).find(Boolean) || "";
  const locality = pick("neighbourhood", "suburb", "quarter", "hamlet", "locality", "residential", "village", "city_district", "borough");
  const city = pick("city", "town", "municipality", "village", "city_district");
  const district = pick("state_district", "county", "district");
  const state = pick("state", "province", "region");
  const country = pick("country");
  const street = [pick("house_number"), pick("road", "pedestrian", "residential")].filter(Boolean).join(" ");
  const structured = uniqueParts([locality || city || street, locality ? city : "", district, state, country]);
  if (structured.length) return structured.join(", ");
  return uniqueParts(String(displayName).split(",")).join(", ");
}

function cachedAddress(key) {
  const cached = addressCache.get(key);
  if (!cached) return "";
  if (cached.expiresAt <= Date.now()) {
    addressCache.delete(key);
    return "";
  }
  addressCache.delete(key);
  addressCache.set(key, cached);
  return cached.address;
}

function fetchAtPolicyRate(url, userAgent) {
  const task = requestQueue.then(async () => {
    const delay = Math.max(0, nextRequestAt - Date.now());
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    nextRequestAt = Date.now() + MIN_REQUEST_INTERVAL_MS;
    return fetch(url, { headers: { Accept: "application/json", "Accept-Language": "en", "User-Agent": userAgent }, signal: AbortSignal.timeout(4000) });
  });
  requestQueue = task.then(() => undefined, () => undefined);
  return task;
}

export async function reverseGeocodeLocation(location, config = {}) {
  const { latitude, longitude } = location || {};
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return "";
  const cacheKey = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  const cached = cachedAddress(cacheKey);
  if (cached) return cached;
  try {
    const endpoint = new URL(config.reverseGeocoderUrl || DEFAULT_ENDPOINT);
    endpoint.search = new URLSearchParams({ format: "jsonv2", addressdetails: "1", zoom: "14", layer: "address", lat: String(latitude), lon: String(longitude) }).toString();
    const response = await fetchAtPolicyRate(endpoint, config.reverseGeocoderUserAgent || "ProJeniusStaffPortal/1.0");
    if (!response.ok) return "";
    const result = await response.json();
    const address = formatReverseGeocodeAddress(result?.address, result?.display_name);
    if (!address) return "";
    if (addressCache.size >= MAX_CACHE_ENTRIES) addressCache.delete(addressCache.keys().next().value);
    addressCache.set(cacheKey, { address, expiresAt: Date.now() + CACHE_TTL_MS });
    return address;
  } catch {
    return "";
  }
}
