import mongoose from "mongoose";

const AttendanceCorrectionRequestSchema = new mongoose.Schema({
  employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  attendanceId: { type: mongoose.Schema.Types.ObjectId, ref: "Attendance", default: null },
  workDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  requestedValues: { type: mongoose.Schema.Types.Mixed, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  status: { type: String, enum: ["Pending", "Reviewing", "Approved", "Rejected"], default: "Pending" },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  reviewerName: { type: String, default: "", maxlength: 120 },
  reviewReason: { type: String, default: "", maxlength: 1000 },
  reviewedAt: { type: Date, default: null }
}, { timestamps: true, strict: "throw", collection: "attendance_correction_requests" });
AttendanceCorrectionRequestSchema.index({ employeeId: 1, workDate: 1, status: 1 }, { unique: true, partialFilterExpression: { status: "Pending" } });
AttendanceCorrectionRequestSchema.index({ status: 1, createdAt: -1 });
export default mongoose.model("AttendanceCorrectionRequest", AttendanceCorrectionRequestSchema, "attendance_correction_requests");
