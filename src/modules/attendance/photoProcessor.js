import sharp from "sharp";
import { HttpError } from "../../shared/errors/AppError.js";

const supportedFormats = new Set(["jpeg", "png", "webp"]);

export async function optimizeAttendancePhoto(input) {
  let metadata;
  try {
    metadata = await sharp(input, { failOn: "error" }).metadata();
  } catch {
    throw new HttpError(400, "INVALID_PHOTO", "The uploaded file is not a valid, readable image.");
  }
  if ((metadata.width || 0) * (metadata.height || 0) > 40_000_000) {
    throw new HttpError(413, "PHOTO_DIMENSIONS_TOO_LARGE", "The attendance image exceeds the 40-megapixel processing limit.");
  }
  if (!supportedFormats.has(metadata.format) || !metadata.width || !metadata.height || (metadata.pages || 1) !== 1) {
    throw new HttpError(400, "UNSUPPORTED_PHOTO", "Use a single-frame JPEG, PNG, or WebP attendance photo.");
  }
  try {
    const result = await sharp(input, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    return {
      buffer: result.data,
      originalFormat: metadata.format,
      originalSizeBytes: input.length,
      sizeBytes: result.data.length,
      width: result.info.width,
      height: result.info.height,
      contentType: "image/webp"
    };
  } catch {
    throw new HttpError(422, "PHOTO_PROCESSING_FAILED", "The attendance photo could not be optimized. Capture a new photo and try again.");
  }
}
