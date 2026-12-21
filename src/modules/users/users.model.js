import mongoose from "mongoose";

const pageIds = ["dashboard", "employees", "attendance", "leave", "calendar", "notifications", "reports", "work-reports", "profile", "settings", "user-access", "support-requests"];
const UserSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  loginId: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 80 },
  employeeId: { type: String, unique: true, sparse: true, trim: true, maxlength: 80 },
  email: { type: String, lowercase: true, trim: true, maxlength: 254 },
  phone: { type: String, default: "", trim: true, maxlength: 40 },
  workLocation: { type: String, default: "", trim: true, maxlength: 120 },
  profilePhotoStorageKey: { type: String, default: "", maxlength: 240 },
  role: { type: String, enum: ["super_admin", "admin", "staff"], required: true },
  department: { type: String, trim: true, maxlength: 100, default: "" },
  designation: { type: String, trim: true, maxlength: 120, default: "" },
  joinedDate: { type: String, default: "", match: /^(|\d{4}-\d{2}-\d{2})$/ },
  status: { type: String, enum: ["active", "inactive"], default: "active", required: true },
  lastLoginAt: { type: Date, default: null },
  passwordHash: { type: String, required: true, select: false },
  permissions: { type: Map, of: Boolean, default: () => new Map(), validate: value => [...value.keys()].every(key => pageIds.includes(key)) },
  preferences: {
    weekStartsMonday: { type: Boolean, default: true },
    emailNotifications: { type: Boolean, default: true },
    leaveReviewReminders: { type: Boolean, default: true },
    defaultAttendanceTime: { type: String, default: "09:00", match: /^(?:[01]\d|2[0-3]):[0-5]\d$/ },
    absenceCutoffTime: { type: String, match: /^(?:[01]\d|2[0-3]):[0-5]\d$/ },
    morningUpdateEnabled: { type: Boolean, default: false },
    morningUpdateStartTime: { type: String, default: "", match: /^(?:[01]\d|2[0-3]):[0-5]\d$|^$/ },
    morningUpdateEndTime: { type: String, default: "", match: /^(?:[01]\d|2[0-3]):[0-5]\d$|^$/ },
    eveningUpdateEnabled: { type: Boolean, default: false },
    eveningUpdateStartTime: { type: String, default: "", match: /^(?:[01]\d|2[0-3]):[0-5]\d$|^$/ },
    eveningUpdateEndTime: { type: String, default: "", match: /^(?:[01]\d|2[0-3]):[0-5]\d$|^$/ }
  },
  sessionVersion: { type: Number, default: 0 }
}, { timestamps: true, strict: "throw", collection: "users" });
UserSchema.index({ role: 1, status: 1, department: 1 });
UserSchema.index({ name: 1, email: 1, employeeId: 1 });
UserSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: "string", $gt: "" } }, name: "unique_user_email" });
UserSchema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: "super_admin" }, name: "one_super_admin_only" });
export default mongoose.model("User", UserSchema, "users");
