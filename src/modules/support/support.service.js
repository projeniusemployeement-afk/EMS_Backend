import SupportTicket from "./supportTicket.model.js";
import SupportTicketCounter from "./supportTicketCounter.model.js";
import User from "../users/users.model.js";
import Notification from "../notifications/notifications.model.js";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";
import { HttpError } from "../../shared/errors/AppError.js";

const categories = ["Attendance", "Leave Management", "Profile", "Login & Account Access", "Calendar", "Notifications", "Technical Issue", "Other"];
const statuses = ["Open", "In Progress", "Resolved"];
const clean = (value, field, max) => {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new HttpError(400, "INVALID_SUPPORT_FIELD", `${field} is required and must be ${max} characters or fewer.`);
  return value.trim();
};
const view = (ticket, employee = null) => ({ id: String(ticket._id), ticketId: ticket.ticketId, employeeId: String(ticket.employeeId?._id || ticket.employeeId), employeeName: employee?.name || ticket.employeeId?.name || "", employeeNumber: employee?.employeeId || ticket.employeeId?.employeeId || "", subject: ticket.subject, category: ticket.category, customCategory: ticket.customCategory || "", categoryLabel: ticket.category === "Other" && ticket.customCategory ? `Other: ${ticket.customCategory}` : ticket.category, description: ticket.description, attachment: Boolean(ticket.attachmentStorageKey), attachmentUrl: ticket.attachmentStorageKey ? `/support/${ticket._id}/attachment` : "", status: ticket.status, replies: (ticket.replies || []).map(reply => ({ id: String(reply._id), authorName: reply.authorName, authorRole: reply.authorRole, message: reply.message, createdAt: reply.createdAt })), statusHistory: ticket.statusHistory || [], createdAt: ticket.createdAt, updatedAt: ticket.updatedAt });

export async function createTicket(actor, body, attachment, { Ticket = SupportTicket, Counter = SupportTicketCounter, notify = notifyAdmins } = {}) {
  const subject = clean(body.subject, "Subject", 160);
  const description = clean(body.description, "Description", 5000);
  if (!categories.includes(body.category)) throw new HttpError(400, "INVALID_SUPPORT_CATEGORY", "Choose a valid support category.");
  const customCategory = body.category === "Other" ? clean(body.customCategory, "Custom issue category", 100) : "";
  if (body.category !== "Other" && body.customCategory) throw new HttpError(400, "INVALID_SUPPORT_CATEGORY", "A custom category is only accepted when Other is selected.");
  if (attachment && !["image/jpeg", "image/png", "image/webp"].includes(attachment.mimetype)) throw new HttpError(400, "INVALID_SUPPORT_ATTACHMENT", "Choose a JPEG, PNG, or WebP screenshot.");
  const year = new Date().getFullYear();
  let sequence;
  for (let attempt = 0; attempt < 3 && !sequence; attempt += 1) {
    try { sequence = await Counter.findOneAndUpdate({ _id: String(year) }, { $inc: { sequence: 1 } }, { upsert: true, new: true, setDefaultsOnInsert: true }); }
    catch (error) { if (error?.code !== 11000 || attempt === 2) throw error; }
  }
  const ticketId = `SUP-${year}-${String(sequence.sequence).padStart(5, "0")}`;
  const ticket = await Ticket.create({ ticketId, employeeId: actor._id, subject, category: body.category, customCategory, description, attachmentStorageKey: attachment?.storageKey || "", attachmentMimeType: attachment?.mimetype || "", statusHistory: [{ status: "Open", changedBy: actor._id, changedByName: actor.name }] });
  await notify({ permission: "support-requests", kind: "support", title: "New Support Request", body: `${actor.name} submitted ${ticket.ticketId}: ${subject}`, relatedEntityId: ticket._id, relatedEntityType: "SupportTicket", actionUrl: "/support-requests", dedupeKey: `support:${ticket._id}:created` });
  return view(ticket);
}

export async function listOwnTickets(actor, query = {}, { Ticket = SupportTicket } = {}) {
  const filter = { employeeId: actor._id };
  if (query.q) { const escaped = String(query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); if (escaped) filter.$or = [{ ticketId: new RegExp(escaped, "i") }, { subject: new RegExp(escaped, "i") }]; }
  const rows = await Ticket.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
  return rows.map(row => view(row));
}

export async function listTickets(query = {}, { Ticket = SupportTicket } = {}) {
  const filter = {};
  if (query.status) { if (!statuses.includes(query.status)) throw new HttpError(400, "INVALID_SUPPORT_STATUS", "Choose a valid support status."); filter.status = query.status; }
  if (query.category) { if (!categories.includes(query.category)) throw new HttpError(400, "INVALID_SUPPORT_CATEGORY", "Choose a valid support category."); filter.category = query.category; }
  if (query.from || query.to) { filter.createdAt = {}; for (const [key, value] of [["$gte", query.from], ["$lte", query.to]]) if (value) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(+new Date(`${value}T00:00:00.000Z`))) throw new HttpError(400, "INVALID_DATE", "Enter a valid date range."); filter.createdAt[key] = new Date(`${value}T${key === "$gte" ? "00:00:00.000" : "23:59:59.999"}Z`); } if (filter.createdAt.$gte && filter.createdAt.$lte && filter.createdAt.$gte > filter.createdAt.$lte) throw new HttpError(400, "INVALID_DATE_RANGE", "The start date must be on or before the end date."); }
  if (query.q) { const escaped = String(query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); if (escaped) { const regex = new RegExp(escaped, "i"); const users = await User.find({ $or: [{ name: regex }, { employeeId: regex }] }).select("_id").lean(); filter.$or = [{ ticketId: regex }, { subject: regex }, { employeeId: { $in: users.map(user => user._id) } }]; } }
  const [rows, total, open, inProgress, resolved] = await Promise.all([Ticket.find(filter).sort({ updatedAt: -1 }).limit(500).populate("employeeId", "name employeeId email phone department designation").lean(), Ticket.countDocuments(filter), Ticket.countDocuments({ status: "Open" }), Ticket.countDocuments({ status: "In Progress" }), Ticket.countDocuments({ status: "Resolved" })]);
  return { data: rows.map(row => view(row)), summary: { total: await Ticket.countDocuments({}), open, inProgress, resolved }, filteredTotal: total };
}

export async function getTicket(actor, ticketId, isAdmin = false, { Ticket = SupportTicket } = {}) {
  const filter = isAdmin ? {} : { employeeId: actor._id };
  const ticket = await Ticket.findOne({ ...filter, ...( /^[\da-f]{24}$/i.test(String(ticketId)) ? { _id: ticketId } : { ticketId: String(ticketId) }) }).populate("employeeId", "name employeeId email phone department designation");
  if (!ticket) throw new HttpError(404, "SUPPORT_TICKET_NOT_FOUND", "Support request not found.");
  return view(ticket);
}

export async function updateTicket(actor, ticketId, body, { Ticket = SupportTicket, NotificationModel = Notification } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !["status", "reply"].includes(key)) || (body.status === undefined && body.reply === undefined)) throw new HttpError(400, "INVALID_SUPPORT_UPDATE", "Provide a valid status change or reply.");
  if (!/^[\da-f]{24}$/i.test(String(ticketId))) throw new HttpError(400, "INVALID_SUPPORT_TICKET", "Support request ID is invalid.");
  const ticket = await Ticket.findById(ticketId).populate("employeeId", "name employeeId");
  if (!ticket) throw new HttpError(404, "SUPPORT_TICKET_NOT_FOUND", "Support request not found.");
  let changed = false;
  if (body.status !== undefined) {
    if (!statuses.includes(body.status)) throw new HttpError(400, "INVALID_SUPPORT_STATUS", "Choose a valid support status.");
    if (ticket.status !== body.status) { ticket.status = body.status; ticket.statusHistory.push({ status: body.status, changedBy: actor._id, changedByName: actor.name }); changed = true; }
  }
  if (body.reply !== undefined) {
    const reply = clean(body.reply, "Reply", 4000);
    ticket.replies.push({ authorId: actor._id, authorName: actor.name, authorRole: actor.role, message: reply });
    changed = true;
    // Notifications are written after the ticket save below so a failed update
    // cannot advertise a reply that was not persisted.
  }
  await ticket.save();
  if (body.reply !== undefined) await NotificationModel.create({ employeeId: ticket.employeeId._id, title: `Reply to ${ticket.ticketId}`, body: String(body.reply).trim().slice(0, 500), kind: "support", relatedEntityId: ticket._id, relatedEntityType: "SupportTicket", actionUrl: "/support", dedupeKey: `support:${ticket._id}:reply:${ticket.replies.length}` });
  if (changed && body.status !== undefined) await NotificationModel.create({ employeeId: ticket.employeeId._id, title: `Request ${body.status.toLowerCase()}`, body: `${ticket.ticketId} is now ${body.status}.`, kind: "support", relatedEntityId: ticket._id, relatedEntityType: "SupportTicket", actionUrl: "/support", dedupeKey: `support:${ticket._id}:status:${ticket.statusHistory.length}` });
  return view(ticket);
}

export async function getSuperAdminContact({ UserModel = User } = {}) {
  const user = await UserModel.findOne({ role: "super_admin", status: "active" }).select("name email phone").lean();
  return user ? { name: user.name, email: user.email || "", phone: /^\d{10}$/.test(String(user.phone || "").trim()) ? user.phone.trim() : "" } : null;
}
