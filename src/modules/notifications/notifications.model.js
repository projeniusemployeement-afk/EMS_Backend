import mongoose from "mongoose";

const NotificationSchema = new mongoose.Schema({
  employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  title: { type: String, required: true, trim: true, maxlength: 160 },
  body: { type: String, required: true, trim: true, maxlength: 2000 },
  kind: { type: String, enum: ["leave", "calendar", "attendance", "employee", "work_suggestion", "support", "system"], default: "system" },
  relatedEntityId: { type: mongoose.Schema.Types.ObjectId, default: null },
  relatedEntityType: { type: String, default: "", maxlength: 40 },
  actionUrl: { type: String, default: "", maxlength: 200 },
  dedupeKey: { type: String, default: "", maxlength: 240 },
  workDate: { type: String, match: /^$|^\d{4}-\d{2}-\d{2}$/, default: "" },
  readAt: { type: Date, default: null }
}, { timestamps: true, strict: "throw", collection: "notifications" });
NotificationSchema.index({ employeeId: 1, createdAt: -1 });
NotificationSchema.index({ employeeId: 1, readAt: 1 });
NotificationSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: "string", $gt: "" } } });
export default mongoose.model("Notification", NotificationSchema, "notifications");
