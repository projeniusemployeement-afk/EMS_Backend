import User from "../users/users.model.js";
import { HttpError } from "../../shared/errors/AppError.js";

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const reportSettingKeys = ["morningUpdateEnabled", "morningUpdateStartTime", "morningUpdateEndTime", "eveningUpdateEnabled", "eveningUpdateStartTime", "eveningUpdateEndTime"];
const allowed = new Set(["weekStartsMonday", "emailNotifications", "leaveReviewReminders", "defaultAttendanceTime", "absenceCutoffTime", ...reportSettingKeys]);
const defaults = { morningUpdateEnabled: false, morningUpdateStartTime: "", morningUpdateEndTime: "", eveningUpdateEnabled: false, eveningUpdateStartTime: "", eveningUpdateEndTime: "" };

function validateReportWindows(preferences, input) {
  for (const key of reportSettingKeys) {
    if (!(key in input)) continue;
    const value = input[key];
    const enabled = key.endsWith("Enabled");
    if (enabled ? typeof value !== "boolean" : typeof value !== "string" || value !== "" && !timePattern.test(value)) {
      throw new HttpError(400, enabled ? "INVALID_FIELD" : "INVALID_TIME", `${key} has an invalid value.`);
    }
  }
  const next = { ...defaults, ...preferences, ...input };
  for (const prefix of ["morningUpdate", "eveningUpdate"]) {
    if (!next[`${prefix}Enabled`]) continue;
    const start = next[`${prefix}StartTime`], end = next[`${prefix}EndTime`];
    if (!timePattern.test(start || "") || !timePattern.test(end || "")) throw new HttpError(400, "WORK_REPORT_WINDOW_REQUIRED", `Set valid start and end times before enabling ${prefix === "morningUpdate" ? "Morning" : "Evening"} Update.`);
    if (start >= end) throw new HttpError(400, "INVALID_TIME_RANGE", `${prefix === "morningUpdate" ? "Morning" : "Evening"} Update end time must be later than its start time.`);
  }
}

export async function updateUserSettings(userId, input = {}, models = {}) {
  const UserModel = models.UserModel || User;
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !allowed.has(key))) throw new HttpError(400, "INVALID_FIELD", "Unknown settings were submitted.");
  for (const key of ["weekStartsMonday", "emailNotifications", "leaveReviewReminders"]) if (key in input && typeof input[key] !== "boolean") throw new HttpError(400, "INVALID_FIELD", `${key} must be true or false.`);
  for (const key of ["defaultAttendanceTime", "absenceCutoffTime"]) if (key in input && (typeof input[key] !== "string" || !timePattern.test(input[key]))) throw new HttpError(400, "INVALID_TIME", `${key} must use HH:mm.`);
  const sharedKeys = [...reportSettingKeys, "absenceCutoffTime"];
  const updatesShared = sharedKeys.some(key => key in input);
  const owner = updatesShared ? await UserModel.findOne({ role: "super_admin", status: "active" }) : null;
  if (updatesShared && !owner) throw new HttpError(503, "SETTINGS_OWNER_UNAVAILABLE", "Shared settings are temporarily unavailable.");
  if (reportSettingKeys.some(key => key in input)) validateReportWindows(owner.preferences || {}, input);
  const user = await UserModel.findById(userId);
  if (!user) throw new HttpError(404, "USER_NOT_FOUND", "Account not found.");
  const personalInput = Object.fromEntries(Object.entries(input).filter(([key]) => !sharedKeys.includes(key)));
  Object.assign(user.preferences, personalInput);
  if (Object.keys(personalInput).length) await user.save();
  if (owner) {
    for (const key of sharedKeys) if (key in input) owner.preferences[key] = input[key];
    await owner.save();
  }
  return getSharedSettings(userId, { UserModel });
}

export async function getSharedSettings(userId, models = {}) {
  const UserModel = models.UserModel || User;
  const [user, owner] = await Promise.all([
    UserModel.findById(userId).select("preferences").lean(),
    UserModel.findOne({ role: "super_admin", status: "active" }).select("preferences.absenceCutoffTime preferences.morningUpdateEnabled preferences.morningUpdateStartTime preferences.morningUpdateEndTime preferences.eveningUpdateEnabled preferences.eveningUpdateStartTime preferences.eveningUpdateEndTime").lean()
  ]);
  return { ...user?.preferences, absenceCutoffTime: owner?.preferences?.absenceCutoffTime || "", ...defaults, ...Object.fromEntries(reportSettingKeys.map(key => [key, owner?.preferences?.[key] ?? defaults[key]])) };
}
