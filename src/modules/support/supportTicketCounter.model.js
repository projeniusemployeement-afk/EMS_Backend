import mongoose from "mongoose";
const Schema = new mongoose.Schema({ _id: { type: String, required: true }, sequence: { type: Number, default: 0, min: 0 } }, { versionKey: false, collection: "support_ticket_counters" });
export default mongoose.models.SupportTicketCounter || mongoose.model("SupportTicketCounter", Schema);
