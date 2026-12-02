import mongoose from "mongoose";

const CounterSchema = new mongoose.Schema({
  _id: { type: String, enum: ["EMP", "ADM"] },
  sequence: { type: Number, default: 0, min: 0 }
}, { versionKey: false, collection: "account_id_counters" });

export default mongoose.models.AccountCounter || mongoose.model("AccountCounter", CounterSchema, "account_id_counters");
