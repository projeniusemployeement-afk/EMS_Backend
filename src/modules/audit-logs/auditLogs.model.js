import mongoose from "mongoose";

const AuditLogSchema = new mongoose.Schema({
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  action: { type: String, required: true, maxlength: 100 },
  resourceType: { type: String, required: true, maxlength: 80 },
  resourceId: { type: String, default: "", maxlength: 120 },
  details: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  occurredAt: { type: Date, default: Date.now, expires: "730d" }
}, { versionKey: false, strict: true, collection: "audit_logs" });
AuditLogSchema.index({ actorId: 1, occurredAt: -1 });
AuditLogSchema.index({ resourceType: 1, resourceId: 1, occurredAt: -1 });
AuditLogSchema.index({ resourceType: 1, action: 1, occurredAt: -1 });
export default mongoose.model("AuditLog", AuditLogSchema, "audit_logs");
