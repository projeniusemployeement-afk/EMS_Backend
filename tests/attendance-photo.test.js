import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { optimizeAttendancePhoto } from "../src/modules/attendance/photoProcessor.js";
import { createPhotoStorage } from "../src/modules/attendance/photoStorage.js";

test("attendance photo is re-encoded as bounded WebP and source metadata is removed", async t => {
  const input = await sharp({ create: { width: 1600, height: 900, channels: 3, background: { r: 25, g: 80, b: 160 } } })
    .jpeg({ quality: 90 }).withMetadata({ orientation: 6 }).toBuffer();
  const optimized = await optimizeAttendancePhoto(input);
  const outputMetadata = await sharp(optimized.buffer).metadata();
  assert.equal(optimized.originalFormat, "jpeg");
  assert.equal(optimized.contentType, "image/webp");
  assert.equal(outputMetadata.format, "webp");
  assert.ok(optimized.width <= 1280 && optimized.height <= 1280);
  assert.equal(outputMetadata.exif, undefined);
  assert.equal(outputMetadata.icc, undefined);
  assert.equal(outputMetadata.width, optimized.width);
  assert.equal(outputMetadata.height, optimized.height);
  t.diagnostic(`Optimization fixture: JPEG ${input.length} bytes -> WebP ${optimized.sizeBytes} bytes (${optimized.width}x${optimized.height}); reduction ${(((input.length - optimized.sizeBytes) / input.length) * 100).toFixed(1)}%.`);
});

test("attendance photo processor rejects corrupt and unsupported image bytes", async () => {
  await assert.rejects(optimizeAttendancePhoto(Buffer.from("not an image")), { code: "INVALID_PHOTO" });
  await assert.rejects(optimizeAttendancePhoto(Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"1\"/></svg>")), { code: "UNSUPPORTED_PHOTO" });
});

test("attendance photo processor rejects dimensions above the 40-megapixel limit", async () => {
  const oversized = await sharp({ create: { width: 6400, height: 6400, channels: 3, background: { r: 128, g: 128, b: 128 } } }).jpeg({ quality: 15 }).toBuffer();
  await assert.rejects(optimizeAttendancePhoto(oversized), { code: "PHOTO_DIMENSIONS_TOO_LARGE", status: 413 });
});

test("private local storage adapter writes, reads, deletes, and confines object keys", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "projenius-photos-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const storage = createPhotoStorage({ photoStorageProvider: "local", photoStorageDir: root });
  const key = "staff/date/unique.webp";
  const bytes = Buffer.from("private-webp-bytes");
  await storage.put(key, bytes, "image/webp");
  assert.deepEqual(await storage.get(key), bytes);
  await assert.rejects(storage.put("../escape.webp", bytes, "image/webp"));
  await storage.delete(key);
  await assert.rejects(storage.get(key), { code: "ENOENT" });
});

test("S3 storage adapter propagates object-store upload failures for safe request handling", async () => {
  const storage = createPhotoStorage({
    photoStorageProvider: "s3", photoRegion: "auto", photoEndpoint: "https://storage.example.test",
    photoAccessKeyId: "test-access", photoSecretAccessKey: "test-secret", photoBucket: "private-test"
  }, { s3Client: { send: async () => { throw new Error("storage unavailable"); } } });
  await assert.rejects(storage.put("staff/date/id.webp", Buffer.from("image"), "image/webp"), /storage unavailable/);
});
