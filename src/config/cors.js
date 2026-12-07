import cors from "cors";
import { HttpError } from "../shared/errors/AppError.js";

export function createCorsMiddleware(config) {
  return cors({
    origin(origin, callback) {
      if (!origin || config.origins.includes(origin)) return callback(null, true);
      return callback(new HttpError(403, "CORS_ORIGIN_DENIED", "This origin is not allowed."));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-Portal", "Idempotency-Key"]
  });
}
