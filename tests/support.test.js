import test from "node:test";
import assert from "node:assert/strict";
import { createTicket, getSuperAdminContact, getTicket, updateTicket } from "../src/modules/support/support.service.js";

test("support requests receive server-generated yearly IDs and notify support admins", async () => {
  let allocated = false, saved, notice;
  const Counter = { findOneAndUpdate: async (filter, update, options) => { assert.equal(filter._id, String(new Date().getFullYear())); assert.equal(update.$inc.sequence, 1); assert.equal(options.upsert, true); allocated = true; return { sequence: 23 }; } };
  const Ticket = { create: async value => { saved = { ...value, _id: "0123456789abcdef01234567", replies: [], statusHistory: [], createdAt: new Date(), updatedAt: new Date() }; return saved; } };
  const result = await createTicket({ _id: "111111111111111111111111", name: "Staff Member" }, { subject: "Portal access", category: "Technical Issue", description: "I cannot open reports." }, null, { Counter, Ticket, notify: async value => { notice = value; } });
  assert.equal(allocated, true);
  assert.match(result.ticketId, /^SUP-\d{4}-00023$/);
  assert.equal(saved.employeeId, "111111111111111111111111");
  assert.equal(notice.permission, "support-requests");
  assert.equal(notice.kind, "support");
});

test("support ticket validation rejects empty content and unsupported categories", async () => {
  let calls = 0;
  const Counter = { findOneAndUpdate: async () => { calls += 1; return { sequence: 1 }; } };
  await assert.rejects(createTicket({ _id: "staff" }, { subject: " ", category: "Other", description: "Issue" }, null, { Counter, Ticket: {} }), error => error.status === 400);
  await assert.rejects(createTicket({ _id: "staff" }, { subject: "Issue", category: "Made up", description: "Details" }, null, { Counter, Ticket: {} }), error => error.status === 400);
  assert.equal(calls, 0);
});

test("Other category requires and persists a custom label, and invalid Super Admin phones are withheld", async () => {
  let ticketValue;
  const Counter = { findOneAndUpdate: async () => ({ sequence: 4 }) };
  const Ticket = { create: async value => { ticketValue = { ...value, _id: "0123456789abcdef01234567", replies: [], statusHistory: [] }; return ticketValue; } };
  await assert.rejects(createTicket({ _id: "staff" }, { subject: "Question", category: "Other", description: "Details" }, null, { Counter, Ticket }), error => error.status === 400);
  const created = await createTicket({ _id: "staff", name: "Staff" }, { subject: "Question", category: "Other", customCategory: "Payroll access", description: "Details" }, null, { Counter, Ticket });
  assert.equal(ticketValue.customCategory, "Payroll access");
  assert.equal(created.categoryLabel, "Other: Payroll access");
  const contact = await getSuperAdminContact({ UserModel: { findOne: () => ({ select: () => ({ lean: async () => ({ name: "Super Admin", email: "admin@projenius.in", phone: "111" }) }) }) } });
  assert.equal(contact.phone, "");
  assert.equal(contact.email, "admin@projenius.in");
});

test("staff ticket lookup is owner-scoped and admin updates preserve replies and status history", async () => {
  let query;
  const Ticket = { findOne: value => { query = value; return { populate: async () => null }; } };
  await assert.rejects(getTicket({ _id: "staff-one" }, "SUP-2026-00001", false, { Ticket }), error => error.status === 404);
  assert.equal(query.employeeId, "staff-one");
  assert.equal(query.ticketId, "SUP-2026-00001");

  const ticket = { _id: "0123456789abcdef01234567", ticketId: "SUP-2026-00001", employeeId: { _id: "staff-one" }, status: "Open", replies: [], statusHistory: [], save: async () => {}, };
  const notices = [];
  const Model = { findById: () => ({ populate: async () => ticket }) };
  const result = await updateTicket({ _id: "admin-one", name: "Admin", role: "admin" }, ticket._id, { status: "Resolved", reply: "This has been fixed." }, { Ticket: Model, NotificationModel: { create: async value => notices.push(value) } });
  assert.equal(ticket.status, "Resolved");
  assert.equal(ticket.replies[0].message, "This has been fixed.");
  assert.equal(ticket.statusHistory[0].changedBy, "admin-one");
  assert.equal(result.status, "Resolved");
  assert.equal(notices.length, 2);
  assert.equal(notices[0].employeeId, "staff-one");
});
