import test from "node:test";
import assert from "node:assert/strict";
import { formatReverseGeocodeAddress, reverseGeocodeLocation } from "../src/modules/attendance/reverseGeocoder.js";

test("reverse-geocode address formatter orders locality through country and removes duplicates", () => {
  assert.equal(formatReverseGeocodeAddress({
    neighbourhood: "Kalavasal", city: "Madurai", county: "Madurai", state: "Tamil Nadu", country: "India"
  }), "Kalavasal, Madurai, Tamil Nadu, India");
  assert.equal(formatReverseGeocodeAddress({ city: "Madurai", state_district: "Madurai", state: "Tamil Nadu", country: "India" }), "Madurai, Tamil Nadu, India");
});

test("reverse geocoder identifies the app, uses best available structured address, and caches results", async t => {
  const originalFetch = globalThis.fetch;
  let requestCount = 0;
  globalThis.fetch = async (_url, options) => {
    requestCount += 1;
    assert.equal(options.headers["User-Agent"], "ProJenius-Test/1.0");
    return { ok: true, json: async () => ({ address: { road: "Main Road", city: "Madurai", county: "Madurai", state: "Tamil Nadu", country: "India" } }) };
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  const location = { latitude: 11.11111, longitude: 76.11111 };
  const config = { reverseGeocoderUrl: "https://geocoder.example/reverse", reverseGeocoderUserAgent: "ProJenius-Test/1.0" };
  assert.equal(await reverseGeocodeLocation(location, config), "Madurai, Tamil Nadu, India");
  assert.equal(await reverseGeocodeLocation(location, config), "Madurai, Tamil Nadu, India");
  assert.equal(requestCount, 1);
});

test("reverse-geocode results safely fall back when the service cannot resolve the coordinate", async t => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ address: {}, display_name: "" }) });
  t.after(() => { globalThis.fetch = originalFetch; });
  assert.equal(await reverseGeocodeLocation({ latitude: 12.34567, longitude: 78.76543 }, { reverseGeocoderUrl: "https://geocoder.example/reverse" }), "");
});
