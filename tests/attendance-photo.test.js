import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { Readable, Writable } from "node:stream";
import sharp from "sharp";
import { optimizeAttendancePhoto } from "../src/modules/attendance/photoProcessor.js";
import { createPhotoStorage, persistPhotoRecord } from "../src/modules/attendance/photoStorage.js";
import { getAttendancePhoto } from "../src/modules/attendance/attendance.controller.js";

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

test("attendance photo processor accepts JPEG, PNG, and WebP input", async () => {
  for (const format of ["jpeg", "png", "webp"]) {
    const input = await sharp({ create: { width: 16, height: 12, channels: 3, background: { r: 25, g: 80, b: 160 } } })[format]().toBuffer();
    const optimized = await optimizeAttendancePhoto(input);
    assert.equal(optimized.originalFormat, format);
    assert.equal(optimized.contentType, "image/webp");
  }
});

test("attendance photo processor rejects dimensions above the 40-megapixel limit", async () => {
  const oversized = await sharp({ create: { width: 6400, height: 6400, channels: 3, background: { r: 128, g: 128, b: 128 } } }).jpeg({ quality: 15 }).toBuffer();
  await assert.rejects(optimizeAttendancePhoto(oversized), { code: "PHOTO_DIMENSIONS_TOO_LARGE", status: 413 });
});

function fakeGridFs() {
  const files = new Map();
  let failUpload = false;
  const bucket = {
    openUploadStream(_filename, options) {
      const id = new mongoose.Types.ObjectId();
      const chunks = [];
      const stream = new Writable({
        write(chunk, _encoding, callback) {
          if (failUpload) return callback(new Error("GridFS upload failed"));
          chunks.push(Buffer.from(chunk));
          callback();
        },
        final(callback) {
          files.set(id.toString(), { bytes: Buffer.concat(chunks), options });
          callback();
        }
      });
      stream.id = id;
      return stream;
    },
    openDownloadStream(id) {
      const file = files.get(id.toString());
      if (!file) return Readable.from((async function* () { throw new Error("FileNotFound: file was not found"); })());
      return Readable.from([file.bytes]);
    },
    async delete(id) {
      if (!files.delete(id.toString())) throw new Error("FileNotFound");
    },
    files,
    setFailUpload(value) { failUpload = value; }
  };
  return bucket;
}

test("GridFS stores photo bytes privately, returns its file ID, and retrieves and deletes them", async () => {
  const bucket = fakeGridFs();
  let receivedDb;
  let bucketName;
  const storage = createPhotoStorage({}, { db: { marker: true }, bucketFactory: (db, name) => { receivedDb = db; bucketName = name; return bucket; } });
  const bytes = Buffer.from("private-webp-bytes");
  const fileId = await storage.put(bytes, "image/webp");
  assert.match(fileId, /^[\da-f]{24}$/i);
  assert.deepEqual(bucket.files.get(fileId).bytes, bytes);
  assert.equal(bucket.files.get(fileId).options.contentType, "image/webp");
  assert.equal(bucket.files.get(fileId).options.metadata.optimized, true);
  assert.deepEqual(await storage.get(fileId), bytes);
  assert.equal(receivedDb.marker, true);
  assert.equal(bucketName, "projenius_photos");
  await storage.delete(fileId);
  await assert.rejects(storage.get(fileId), { code: "PHOTO_NOT_FOUND" });
});

test("GridFS storage rejects invalid references and propagates upload failures", async () => {
  const bucket = fakeGridFs();
  const storage = createPhotoStorage({}, { db: {}, bucketFactory: () => bucket });
  await assert.rejects(storage.get("not-a-file-id"), { code: "PHOTO_NOT_FOUND" });
  await assert.rejects(storage.delete("not-a-file-id"), { code: "PHOTO_NOT_FOUND" });
  bucket.setFailUpload(true);
  await assert.rejects(storage.put(Buffer.from("image"), "image/webp"), /GridFS upload failed/);
  assert.equal(bucket.files.size, 0);
});

test("GridFS storage requires the existing MongoDB connection", async () => {
  const storage = createPhotoStorage({}, { db: () => null });
  await assert.rejects(storage.get("0123456789abcdef01234567"), /MongoDB connection is not ready/);
});

test("a failed attendance or profile record write deletes its newly uploaded GridFS file", async () => {
  const bucket = fakeGridFs();
  const storage = createPhotoStorage({}, { db: {}, bucketFactory: () => bucket });
  const fileId = await storage.put(Buffer.from("photo"), "image/webp");
  await assert.rejects(persistPhotoRecord(storage, fileId, async () => { throw new Error("database write failed"); }), /database write failed/);
  assert.equal(bucket.files.has(fileId), false);
});

test("Staff can retrieve only their own stored attendance photo", async () => {
  const attendanceId = "0123456789abcdef01234567";
  const ownerId = "1123456789abcdef01234567";
  const record = { employeeId: ownerId, photoStorageKey: "2123456789abcdef01234567", photoMimeType: "image/webp" };
  const AttendanceModel = { findById: () => ({ select: () => ({ lean: async () => record }) }) };
  const storage = { get: async () => Buffer.from("stored-image") };
  let denied;
  await getAttendancePhoto(storage, AttendanceModel)({ params: { attendanceId }, user: { _id: "3123456789abcdef01234567", role: "staff" } }, {}, error => { denied = error; });
  assert.equal(denied.status, 403);
  let body;
  const headers = {};
  const response = { set: value => Object.assign(headers, value), status: () => response, send: value => { body = value; } };
  let failure;
  await getAttendancePhoto(storage, AttendanceModel)({ params: { attendanceId }, user: { _id: ownerId, role: "staff" } }, response, error => { failure = error; });
  assert.equal(failure, undefined);
  assert.deepEqual(body, Buffer.from("stored-image"));
  assert.equal(headers["Cache-Control"], "private, no-store");
});
