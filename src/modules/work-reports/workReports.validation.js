import { HttpError } from "../../shared/errors/AppError.js";

export function validateDailyUpdate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "INVALID_BODY", "Request data must be an object.");
  if (Object.keys(body).some(key => key !== "message")) throw new HttpError(400, "INVALID_FIELD", "Only the update message may be submitted.");
  if (typeof body.message !== "string") throw new HttpError(400, "INVALID_MESSAGE", "Update message must be text.");
  const message = body.message.trim();
  if (!message) throw new HttpError(400, "MESSAGE_REQUIRED", "Enter an update message before submitting.");
  if (message.length > 5000) throw new HttpError(400, "MESSAGE_TOO_LONG", "Update messages must be 5,000 characters or fewer.");
  return { message };
}

export function validateWorkSuggestion(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "INVALID_BODY", "Request data must be an object.");
  if (Object.keys(body).some(key => key !== "message")) throw new HttpError(400, "INVALID_FIELD", "Only the suggestion message may be submitted.");
  if (typeof body.message !== "string") throw new HttpError(400, "INVALID_MESSAGE", "Suggestion message must be text.");
  const message = body.message.trim();
  if (!message) throw new HttpError(400, "MESSAGE_REQUIRED", "Enter a work suggestion before sending.");
  if (message.length > 5000) throw new HttpError(400, "MESSAGE_TOO_LONG", "Suggestions must be 5,000 characters or fewer.");
  return { message };
}
