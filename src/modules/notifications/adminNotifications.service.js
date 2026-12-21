import User from "../users/users.model.js";
import Notification from "./notifications.model.js";

export async function notifyAdmins({ kind, title, body, relatedEntityId, relatedEntityType, actionUrl, dedupeKey, permission = "notifications" }) {
  try {
    const admins = await User.find({ status: "active", $or: [{ role: "super_admin" }, { role: "admin", [`permissions.${permission}`]: true }] }).select("_id").lean();
    for (const admin of admins) {
      const key = `${String(admin._id)}:${dedupeKey}`;
      try {
        await Notification.create({ employeeId: admin._id, title, body, kind, relatedEntityId, relatedEntityType, actionUrl, dedupeKey: key });
      } catch (error) {
        if (error?.code !== 11000) throw error;
      }
    }
  } catch (error) {
    process.stderr.write(`Admin notification creation failed: ${error.message}\n`);
  }
}
