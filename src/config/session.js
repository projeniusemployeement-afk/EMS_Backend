import session from "express-session";
import MongoStore from "connect-mongo";
import mongoose from "mongoose";
import { HttpError } from "../shared/errors/AppError.js";

export const SESSION_TTL_SECONDS = 8 * 60 * 60;
export const SESSION_COLLECTION = "user_sessions";

export function createSessionMiddleware(config) {
  if (config.nodeEnv === "production" && mongoose.connection.readyState !== 1) throw new Error("MongoDB session storage is required before creating the production app.");
  const store = mongoose.connection.readyState === 1
    ? MongoStore.create({ client: mongoose.connection.getClient(), collectionName: SESSION_COLLECTION, ttl: SESSION_TTL_SECONDS, autoRemove: "native" })
    : new session.MemoryStore();
  const common = {
    secret: config.sessionSecret,
    store,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    // A browser-session cookie is intentionally used; Mongo still enforces the
    // eight-hour server-side expiry and sessionVersion supports revocation.
    cookie: { httpOnly: true, secure: config.secureCookie, sameSite: config.sameSite, path: "/" }
  };
  const admin = session({ ...common, name: "projenius.admin.sid" });
  const staff = session({ ...common, name: "projenius.staff.sid" });
  return (request, response, next) => {
    const header = request.get("X-Portal");
    if (header && header !== "admin" && header !== "staff") return next(new HttpError(400, "INVALID_PORTAL", "Select a valid portal."));
    request.portal = header || "admin";
    request.app.locals.cookieOptions = { httpOnly: true, sameSite: config.sameSite, secure: config.secureCookie, path: "/" };
    (request.portal === "staff" ? staff : admin)(request, response, next);
  };
}
