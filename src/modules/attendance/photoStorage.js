import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

function safeLocalPath(root, key) {
  const absoluteRoot = path.resolve(root);
  const candidate = path.resolve(absoluteRoot, key);
  if (!candidate.startsWith(`${absoluteRoot}${path.sep}`)) throw new Error("Invalid photo storage key.");
  return candidate;
}

export function createPhotoStorage(config, { s3Client } = {}) {
  if (config.photoStorageProvider === "s3") {
    const client = s3Client || new S3Client({
      region: config.photoRegion,
      endpoint: config.photoEndpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: config.photoAccessKeyId, secretAccessKey: config.photoSecretAccessKey }
    });
    const bucket = config.photoBucket;
    return {
      async put(key, body, contentType) {
        await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, CacheControl: "private, no-store", Metadata: { optimized: "true" } }));
      },
      async get(key) {
        const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from(await result.Body.transformToByteArray());
      },
      async delete(key) {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      }
    };
  }

  const root = config.photoStorageDir || "./storage/photos";
  return {
    async put(key, body) {
      const file = safeLocalPath(root, key);
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, body, { flag: "wx", mode: 0o600 });
    },
    async get(key) {
      return readFile(safeLocalPath(root, key));
    },
    async delete(key) {
      await unlink(safeLocalPath(root, key));
    }
  };
}
