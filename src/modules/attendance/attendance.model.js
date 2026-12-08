import mongoose from "mongoose";

const attendanceLocationSchema = new mongoose.Schema({
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
  accuracyMeters: { type: Number, required: true, min: 0, max: 10000 },
  capturedAt: { type: Date, required: true },
  address: { type: String, trim: true, maxlength: 500, default: "" }
}, { _id: false, strict: "throw" });

const AttendanceSchema = new mongoose.Schema({
  employeeId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  workDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  checkInAt: { type: Date, default: null },
  checkInTime: { type: String, default: "", match: /^(?:|(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/ },
  checkOutAt: { type: Date, default: null },
  checkOutTime: { type: String, default: "", match: /^(?:|(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)$/ },
  status: { type: String, enum: ["Present", "Grace Time", "Delayed", "Absent", "Permission", "Leave"], required: true },
  source: { type: String, enum: ["", "employee_gps", "admin_manual"], default: "" },
  adminEditedAt: { type: Date, default: null },
  adminEditedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  manualAddress: { type: String, trim: true, maxlength: 500, default: "" },
  photoStorageKey: { type: String, required: false, maxlength: 240 },
  photoMimeType: { type: String, enum: ["image/webp"], required: false },
  photoSizeBytes: { type: Number, min: 1, required: false },
  photoWidth: { type: Number, min: 1, max: 1280, required: false },
  photoHeight: { type: Number, min: 1, max: 1280, required: false },
  photoUploadedAt: { type: Date, required: false },
  location: { type: attendanceLocationSchema, required: function() { return this.source !== "admin_manual" && ["Present", "Grace Time", "Delayed"].includes(this.status); } },
  absenceReason: { type: String, enum: ["", "cutoff", "approved_leave"], default: "" }
}, { timestamps: true, strict: "throw", optimisticConcurrency: true, collection: "attendance_records" });
AttendanceSchema.index({ employeeId: 1, workDate: 1 }, { unique: true });
AttendanceSchema.index({ workDate: -1, status: 1 });
export default mongoose.model("Attendance", AttendanceSchema, "attendance_records");
