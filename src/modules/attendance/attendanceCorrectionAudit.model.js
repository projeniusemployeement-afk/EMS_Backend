import mongoose from "mongoose";

const AttendanceCorrectionAuditSchema = new mongoose.Schema({
  attendanceId: { type: mongoose.Schema.Types.ObjectId, ref: "Attendance", required: true },
  employeeId: { type: String, required: true, maxlength: 80 },
  employeeName: { type: String, default: "", maxlength: 120 },
  workDate: { type: String, default: "", match: /^$|^\d{4}-\d{2}-\d{2}$/ },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  adminName: { type: String, required: true, maxlength: 120 },
  adminRole: { type: String, default: "", enum: ["", "admin", "super_admin"] },
  action: { type: String, default: "updated", maxlength: 40 },
  changedFields: { type: [String], default: [] },
  previousValues: { type: mongoose.Schema.Types.Mixed, required: true },
  updatedValues: { type: mongoose.Schema.Types.Mixed, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  modifiedAt: { type: Date, required: true, default: Date.now }
}, { versionKey: false, strict: "throw", collection: "attendance_correction_audits" });
AttendanceCorrectionAuditSchema.index({ attendanceId: 1, modifiedAt: -1 });
AttendanceCorrectionAuditSchema.index({ modifiedAt: -1, workDate: 1, employeeId: 1, adminId: 1, action: 1 });
export default mongoose.model("AttendanceCorrectionAudit", AttendanceCorrectionAuditSchema, "attendance_correction_audits");
