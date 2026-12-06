import mongoose from "mongoose";

const AttendanceCorrectionAuditSchema = new mongoose.Schema({
  attendanceId: { type: mongoose.Schema.Types.ObjectId, ref: "Attendance", required: true },
  employeeId: { type: String, required: true, maxlength: 80 },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  adminName: { type: String, required: true, maxlength: 120 },
  previousValues: { type: mongoose.Schema.Types.Mixed, required: true },
  updatedValues: { type: mongoose.Schema.Types.Mixed, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  modifiedAt: { type: Date, required: true, default: Date.now }
}, { versionKey: false, strict: "throw", collection: "attendance_correction_audits" });
AttendanceCorrectionAuditSchema.index({ attendanceId: 1, modifiedAt: -1 });
export default mongoose.model("AttendanceCorrectionAudit", AttendanceCorrectionAuditSchema, "attendance_correction_audits");
