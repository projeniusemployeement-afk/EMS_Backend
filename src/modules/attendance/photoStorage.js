import mongoose from "mongoose";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const GRIDFS_BUCKET_NAME = "projenius_photos";

function objectIdFor(value) {
  if (!/^[\da-f]{24}$/i.test(String(value || ""))) {
    const error = new Error("Stored photo reference is not a GridFS file ID.");
    error.code = "PHOTO_NOT_FOUND";
    throw error;
  }
  return new mongoose.Types.ObjectId(value);
}

function createBucket(database) {
  return new mongoose.mongo.GridFSBucket(database, { bucketName: GRIDFS_BUCKET_NAME });
}

export function createPhotoStorage(_config = {}, { db = () => mongoose.connection.db, bucketFactory = createBucket } = {}) {
  let bucket;
  function getBucket() {
    if (!bucket) {
      const database = typeof db === "function" ? db() : db;
      if (!database) throw new Error("MongoDB connection is not ready for photo storage.");
      bucket = bucketFactory(database, GRIDFS_BUCKET_NAME);
    }
    return bucket;
  }

  return {
    async put(body, contentType) {
      if (!Buffer.isBuffer(body)) throw new TypeError("Photo storage requires a Buffer.");
      const target = getBucket();
      const upload = target.openUploadStream("optimized-photo.webp", {
        contentType,
        metadata: { optimized: true }
      });
      const id = upload.id;
      try {
        await pipeline(Readable.from([body]), upload);
        return id.toString();
      } catch (error) {
        try { await upload.abort?.(); } catch { /* Continue with best-effort cleanup. */ }
        if (id) await target.delete(id).catch(() => {});
        throw error;
      }
    },

    async get(fileId) {
      const target = getBucket();
      const id = objectIdFor(fileId);
      const chunks = [];
      try {
        for await (const chunk of target.openDownloadStream(id)) chunks.push(chunk);
      } catch (error) {
        if (/FileNotFound|file .* not found/i.test(error.message || "")) error.code = "PHOTO_NOT_FOUND";
        throw error;
      }
      return Buffer.concat(chunks);
    },

    async delete(fileId) {
      return getBucket().delete(objectIdFor(fileId));
    }
  };
}

export async function persistPhotoRecord(storage, fileId, persist) {
  try {
    return await persist();
  } catch (error) {
    await storage.delete(fileId).catch(() => {});
    throw error;
  }
}
