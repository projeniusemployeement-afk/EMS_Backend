import mongoose from "mongoose";

const EmployeeSchema = new mongoose.Schema({
  employeeId: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
  loginId: { type: String, default: "", lowercase: true, trim: true, maxlength: 80 },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, unique: true, sparse: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, default: "", lowercase: true, trim: true, maxlength: 254 },
  department: { type: String, default: "", trim: true, maxlength: 100 },
  designation: { type: String, default: "", trim: true, maxlength: 120 },
  status: { type: String, enum: ["Active", "On leave", "Inactive"], default: "Active" },
  joinedDate: { type: String, default: "", match: /^(|\d{4}-\d{2}-\d{2})$/ },
  phone: { type: String, default: "", maxlength: 40 },
  workLocation: { type: String, default: "", trim: true, maxlength: 120 }
}, { timestamps: true, strict: "throw", collection: "employees" });
EmployeeSchema.index({ department: 1, status: 1, name: 1 });
export default mongoose.model("Employee", EmployeeSchema, "employees");
