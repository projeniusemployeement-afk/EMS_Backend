import express from "express";
import { createCorsMiddleware } from "./config/cors.js";
import { configureSecurity } from "./config/security.js";
import { createSessionMiddleware } from "./config/session.js";
import { requireCsrf } from "./shared/middleware/authentication.js";
import { errorHandler, notFound } from "./shared/middleware/errorHandler.js";
import { createApiRouter } from "./routes/index.js";
import { createPhotoStorage } from "./modules/attendance/photoStorage.js";

export function createApp(config) {
  const app = express();
  app.locals.timeZone = config.timeZone;
  app.locals.reverseGeocoderConfig = { reverseGeocoderUrl: config.reverseGeocoderUrl, reverseGeocoderUserAgent: config.reverseGeocoderUserAgent };
  app.locals.photoStorage = config.photoStorage || createPhotoStorage(config);
  app.locals.maxPhotoSizeBytes = config.maxPhotoSizeBytes || 4 * 1024 * 1024;
  configureSecurity(app, config);
  app.use(createCorsMiddleware(config));
  app.use(createSessionMiddleware(config));
  app.use("/api", requireCsrf, createApiRouter());
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
