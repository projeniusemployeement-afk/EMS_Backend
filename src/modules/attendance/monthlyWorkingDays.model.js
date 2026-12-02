import mongoose from "mongoose";

const MonthlyWorkingDaysSchema = new mongoose.Schema({
  year: { type: Number, required: true, min: 1900, max: 2200, validate: Number.isInteger },
  month: { type: Number, required: true, min: 1, max: 12, validate: Number.isInteger },
  workingDates: { type: [String], required: true, validate: value => Array.isArray(value) && new Set(value).size === value.length },
  totalWorkingDays: { type: Number, required: true, min: 0 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true, strict: "throw", collection: "monthly_working_days" });

MonthlyWorkingDaysSchema.index({ year: 1, month: 1 }, { unique: true });
export default mongoose.model("MonthlyWorkingDays", MonthlyWorkingDaysSchema, "monthly_working_days");
