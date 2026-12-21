import { asyncHandler } from "../../shared/utils/asyncHandler.js";
import { HttpError } from "../../shared/errors/AppError.js";
import { createTicket, getSuperAdminContact, getTicket, listOwnTickets, listTickets, updateTicket } from "./support.service.js";
import { notifyAdmins } from "../notifications/adminNotifications.service.js";
import { optimizeAttendancePhoto } from "../attendance/photoProcessor.js";

export const contact = asyncHandler(async (_req, res) => res.json({ data: await getSuperAdminContact() }));
export const mine = asyncHandler(async (req, res) => res.json({ data: await listOwnTickets(req.user, req.query) }));
export const staffCreate = storage => asyncHandler(async (req, res) => {
  let savedKey = "";
  try {
    let mime = req.file?.mimetype || "";
    if (req.file?.buffer) { const image = await optimizeAttendancePhoto(req.file.buffer); mime = image.contentType; savedKey = await storage.put(image.buffer, mime); }
    const result = await createTicket(req.user, req.body, req.file ? { storageKey: savedKey, mimetype: mime } : null, { notify: notifyAdmins });
    res.status(201).json({ data: result });
  } catch (error) { if (savedKey) await storage.delete(savedKey).catch(() => {}); throw error; }
});
export const staffGet = asyncHandler(async (req, res) => res.json({ data: await getTicket(req.user, req.params.id) }));
export const adminList = asyncHandler(async (req, res) => res.json({ data: await listTickets(req.query) }));
export const adminGet = asyncHandler(async (req, res) => res.json({ data: await getTicket(req.user, req.params.id, true) }));
export const adminUpdate = asyncHandler(async (req, res) => res.json({ data: await updateTicket(req.user, req.params.id, req.body) }));
export const attachment = storage => asyncHandler(async (req, res) => {
  const ticket = await getTicket(req.user, req.params.id, req.user.role !== "staff");
  if (req.user.role !== "staff" && req.user.role !== "admin" && req.user.role !== "super_admin") throw new HttpError(403, "FORBIDDEN", "You do not have access to this attachment.");
  const record = await (await import("./supportTicket.model.js")).default.findOne({ _id: ticket.id, ...(req.user.role === "staff" ? { employeeId: req.user._id } : {}) }).select("attachmentStorageKey attachmentMimeType");
  if (!record?.attachmentStorageKey) throw new HttpError(404, "SUPPORT_ATTACHMENT_NOT_FOUND", "No screenshot is attached to this request.");
  let image; try { image = await storage.get(record.attachmentStorageKey); } catch { throw new HttpError(404, "SUPPORT_ATTACHMENT_NOT_FOUND", "The screenshot is unavailable."); }
  res.set({ "Content-Type": record.attachmentMimeType, "Content-Length": String(image.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline; filename=support-screenshot" }).send(image);
});
