import mongoose from "mongoose";

const ReplySchema = new mongoose.Schema({
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  authorName: { type: String, required: true, maxlength: 120 },
  authorRole: { type: String, enum: ["staff", "admin", "super_admin"], required: true },
  message: { type: String, required: true, trim: true, maxlength: 4000 },
  createdAt: { type: Date, default: Date.now }
}, { _id: true });
const StatusHistorySchema = new mongoose.Schema({ status: { type: String, enum: ["Open", "In Progress", "Resolved"], required: true }, changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }, changedByName: { type: String, required: true, maxlength: 120 }, changedAt: { type: Date, default: Date.now } }, { _id: false });
const SupportTicketSchema = new mongoose.Schema({
  ticketId: { type: String, required: true, unique: true },
  employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  subject: { type: String, required: true, trim: true, maxlength: 160 },
  category: { type: String, required: true, enum: ["Attendance", "Leave Management", "Profile", "Login & Account Access", "Calendar", "Notifications", "Technical Issue", "Other"] },
  customCategory: { type: String, default: "", trim: true, maxlength: 100 },
  description: { type: String, required: true, trim: true, maxlength: 5000 },
  attachmentStorageKey: { type: String, default: "", maxlength: 240 },
  attachmentMimeType: { type: String, default: "", enum: ["", "image/jpeg", "image/png", "image/webp"] },
  status: { type: String, enum: ["Open", "In Progress", "Resolved"], default: "Open", index: true },
  replies: { type: [ReplySchema], default: [] },
  statusHistory: { type: [StatusHistorySchema], default: [] }
}, { timestamps: true, strict: "throw", collection: "support_tickets" });
SupportTicketSchema.index({ ticketId: 1 }, { unique: true });
SupportTicketSchema.index({ status: 1, updatedAt: -1 });
export default mongoose.model("SupportTicket", SupportTicketSchema);
