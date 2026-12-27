// src/shared/intake.ts
import { z } from "zod";
var id = z.string().min(1).max(256).refine((x) => x.trim() === x);
var token = z.string().regex(/^[0-9a-f]{64}$/);
var source = z.strictObject({
  channel: id,
  tenant: id,
  account: id,
  kind: z.enum(["dm", "group"]),
  conversation: id,
  thread: id.optional(),
  sender: id
});
var intakeAction = z.discriminatedUnion("action", [
  source.extend({ action: z.literal("connect"), botId: id }),
  z.strictObject({ action: z.literal("pause"), id, paused: z.boolean() }),
  z.strictObject({ action: z.literal("revoke"), id }),
  z.strictObject({ action: z.literal("retry"), id }),
  z.strictObject({ action: z.literal("resolve"), id, sent: z.boolean() }),
  z.strictObject({ action: z.literal("share"), id, text: z.string().trim().min(1).max(1200) })
]);
var route = source.extend({
  id,
  botId: id,
  target: z.string(),
  digest: z.string(),
  paused: z.boolean(),
  revoked: z.boolean()
});
var ticket = z.object({
  id,
  botId: id,
  routeId: id,
  thread: id.optional(),
  mission: id,
  code: id,
  replyRef: z.string(),
  status: z.string(),
  at: z.number()
});
var delivery = z.object({
  id,
  ticketId: id,
  routeId: id,
  botId: id,
  mission: id,
  state: z.enum(["pending", "sending", "failed", "unknown", "sent", "blocked"]),
  kind: z.enum(["status", "summary"]),
  text: z.string(),
  at: z.number(),
  lease: z.string(),
  expires: z.number()
});
var intakeSchema = z.object({
  routes: route.array(),
  tickets: ticket.array(),
  receipts: z.array(z.object({ key: id, fingerprint: id, ticketId: id })),
  outbox: delivery.array()
});
var intakeSource = source.extend({ token });
var intakeStatus = intakeSource.extend({ ref: id });
var message = intakeSource.extend({
  messageId: id,
  fromBot: z.literal(false)
});
var text = z.string().trim().min(1).max(5e3);
var intakeCreate = message.extend({ text, replyRef: id, targetBotId: id.optional() });
var intakeAppend = message.extend({ ref: id, text });
var intakeCancel = message.extend({ ref: id });
var intakeAck = z.strictObject({
  token,
  deliveryId: id,
  lease: id,
  state: z.enum(["sent", "duplicate", "unknown", "failed", "stale-route"])
});
export {
  intakeAck,
  intakeAction,
  intakeAppend,
  intakeCancel,
  intakeCreate,
  intakeSchema,
  intakeSource,
  intakeStatus
};
