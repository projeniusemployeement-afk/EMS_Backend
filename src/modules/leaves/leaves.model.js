import mongoose from "mongoose";

const LeaveRequestSchema = new mongoose.Schema({
  employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  type: { type: String, required: true, trim: true, maxlength: 60 },
  startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  days: { type: Number, required: true, min: 1, max: 366 },
  reason: { type: String, required: true, trim: true, maxlength: 2000 },
  duration: { type: String, enum: ["Full Day", "First Half", "Second Half"], default: "Full Day" },
  startTime: { type: String, default: "", match: /^(?:|(?:0?[1-9]|1[0-2]):[0-5]\d\s(?:AM|PM))$/ },
  endTime: { type: String, default: "", match: /^(?:|(?:0?[1-9]|1[0-2]):[0-5]\d\s(?:AM|PM))$/ },
  rejectionReason: { type: String, default: "", trim: true, maxlength: 1000 },
  status: { type: String, enum: ["Pending", "Approved", "Rejected", "Cancelled"], default: "Pending" },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  reviewedAt: { type: Date, default: null },
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  cancelledAt: { type: Date, default: null },
  cancellationReason: { type: String, default: "", trim: true, maxlength: 1000 },
  cancellationStatus: { type: String, enum: ["None", "Pending", "Approved", "Rejected"], default: "None" },
  cancellationReviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  cancellationReviewedAt: { type: Date, default: null },
  cancellationRejectionReason: { type: String, default: "", trim: true, maxlength: 1000 }
}, { timestamps: true, strict: "throw", collection: "leave_requests" });
LeaveRequestSchema.index({ employeeId: 1, createdAt: -1 });
export default mongoose.model("LeaveRequest", LeaveRequestSchema, "leave_requests");
