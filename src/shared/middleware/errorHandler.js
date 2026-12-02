import mongoose from "mongoose";
import { HttpError } from "../errors/AppError.js";

export function notFound(_request, _response, next) {
  next(new HttpError(404, "NOT_FOUND", "The requested API route was not found."));
}

export function errorHandler(error, request, response, _next) {
  if (error?.code === 11000) return response.status(409).json({ error: { code: "DUPLICATE", message: "A record with that identifier already exists." } });
  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) return response.status(400).json({ error: { code: "INVALID_DATA", message: "The submitted data is invalid." } });
  if (error?.name === "MulterError") return response.status(400).json({ error: { code: "UPLOAD_INVALID", message: "The photo could not be accepted." } });
  let status = Number.isInteger(error?.status) ? error.status : 500;
  const databaseUnavailable = mongoose.connection.readyState !== 1 || /Mongo(Network|ServerSelection|TopologyClosed)|MongooseServerSelection/.test(error?.name || "");
  if (status >= 500) {
    const diagnostic = String(error?.message || "Unknown server error")
      .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "mongodb://[redacted]")
      .replace(/(password|token|secret)=\S+/gi, "$1=[redacted]");
    console.error("API request failed", { method: request.method, path: request.path, name: error?.name, code: error?.code, message: diagnostic });
    if (databaseUnavailable) status = 503;
    return response.status(status).json({ error: { code: databaseUnavailable ? "DATABASE_UNAVAILABLE" : "INTERNAL_ERROR", message: databaseUnavailable ? "The database is temporarily unavailable. Try again shortly." : "The request could not be completed." } });
  }
  return response.status(status).json({ error: { code: error.code || "REQUEST_FAILED", message: error.message } });
}
