import AuditLog from "./auditLogs.model.js";

export function writeAudit(actorId, action, resourceType, resourceId = "", details = {}) {
  const safeDetails = Object.fromEntries(Object.entries(details).filter(([key]) => !/password|token|secret|photo|location|latitude|longitude/i.test(key)));
  return AuditLog.create({ actorId, action, resourceType, resourceId: String(resourceId || ""), details: safeDetails });
}
