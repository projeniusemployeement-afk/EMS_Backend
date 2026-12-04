import mongoose from "mongoose";

const WorkSuggestionSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  adminName: { type: String, required: true, trim: true, maxlength: 120 },
  message: { type: String, required: true, trim: true, maxlength: 5000 },
  createdAt: { type: Date, default: Date.now, required: true },
  readAt: { type: Date, default: null }
}, { _id: true, strict: "throw" });

const LegacySubmissionSchema = new mongoose.Schema({
  workCompleted: { type: String },
  submittedAt: { type: Date }
}, { _id: false, strict: "throw" });

const LegacyReportSchema = new mongoose.Schema({
  workCompleted: { type: String },
  submissions: { type: [LegacySubmissionSchema], default: undefined }
}, { _id: false, strict: "throw" });

const DailyWorkReportSchema = new mongoose.Schema({
  employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  workDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  morningUpdate: { type: String, trim: true, maxlength: 5000, default: "" },
  morningSubmittedAt: { type: Date, default: null },
  eveningUpdate: { type: String, trim: true, maxlength: 5000, default: "" },
  eveningSubmittedAt: { type: Date, default: null },
  // Retain the fields used to recognize submissions written by the legacy report model.
  mainObjective: { type: String, trim: true, maxlength: 5000 },
  planSubmittedAt: { type: Date },
  report: { type: LegacyReportSchema },
  submittedAt: { type: Date },
  suggestions: { type: [WorkSuggestionSchema], default: [] }
}, { timestamps: true, strict: "throw", collection: "daily_work_reports" });

DailyWorkReportSchema.index({ employeeId: 1, workDate: 1 }, { unique: true, name: "one_daily_work_plan_per_staff_date" });
DailyWorkReportSchema.index({ workDate: 1 }, { name: "daily_work_reports_by_date" });

export default mongoose.model("DailyWorkReport", DailyWorkReportSchema, "daily_work_reports");
