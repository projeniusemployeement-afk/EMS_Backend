import mongoose from "mongoose";

const CalendarEventSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, default: "", trim: true, maxlength: 5000 },
  category: { type: String, enum: ["Company", "Holiday", "Meeting", "Training", "Workshop", "Other", "People", "Team"], default: "Other" },
  customCategory: { type: String, default: "", trim: true, maxlength: 120 },
  startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  endDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  startTime: { type: String, default: "" },
  endTime: { type: String, default: "" },
  allDay: { type: Boolean, default: false },
  status: { type: String, enum: ["Draft", "Scheduled", "Published", "Cancelled"], default: "Draft" },
  audience: { type: String, default: "All employees", trim: true, maxlength: 120 },
  customAudience: { type: String, default: "", trim: true, maxlength: 120 },
  scheduledAt: { type: Date, default: null },
  publishedAt: { type: Date, default: null },
  createRequestKey: { type: String, default: "", maxlength: 100 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true, strict: "throw", collection: "calendar_events" });
CalendarEventSchema.index({ status: 1, startDate: 1, endDate: 1 });
CalendarEventSchema.index({ status: 1, scheduledAt: 1 });
CalendarEventSchema.index({ createdBy: 1, createRequestKey: 1 }, { unique: true, partialFilterExpression: { createRequestKey: { $type: "string", $gt: "" } }, name: "unique_calendar_create_request" });
export default mongoose.model("CalendarEvent", CalendarEventSchema, "calendar_events");
