import { z } from 'zod';
// The IM adapter authenticates the event. None of these identities are parsed
// from message text. A token authorizes just one actor in one source.
const id = z
    .string()
    .min(1)
    .max(256)
    .refine((x) => x.trim() === x);
const token = z.string().regex(/^[0-9a-f]{64}$/);
const source = z.strictObject({
    channel: id,
    tenant: id,
    account: id,
    kind: z.enum(['dm', 'group']),
    conversation: id,
    thread: id.optional(),
    sender: id,
});
export const intakeAction = z.discriminatedUnion('action', [
    source.extend({ action: z.literal('connect'), botId: id }),
    z.strictObject({ action: z.literal('pause'), id, paused: z.boolean() }),
    z.strictObject({ action: z.literal('revoke'), id }),
    z.strictObject({ action: z.literal('retry'), id }),
    z.strictObject({ action: z.literal('resolve'), id, sent: z.boolean() }),
    z.strictObject({ action: z.literal('share'), id, text: z.string().trim().min(1).max(1200) }),
]);
const route = source.extend({
    id,
    botId: id,
    target: z.string(),
    digest: z.string(),
    paused: z.boolean(),
    revoked: z.boolean(),
});
const ticket = z.object({
    id,
    botId: id,
    routeId: id,
    thread: id.optional(),
    mission: id,
    code: id,
    replyRef: z.string(),
    status: z.string(),
    at: z.number(),
});
const delivery = z.object({
    id,
    ticketId: id,
    routeId: id,
    botId: id,
    mission: id,
    state: z.enum(['pending', 'sending', 'failed', 'unknown', 'sent', 'blocked']),
    kind: z.enum(['status', 'summary']),
    text: z.string(),
    at: z.number(),
    lease: z.string(),
    expires: z.number(),
});
export const intakeSchema = z.object({
    routes: route.array(),
    tickets: ticket.array(),
    receipts: z.array(z.object({ key: id, fingerprint: id, ticketId: id })),
    outbox: delivery.array(),
});
// Host-only v1 contract. One message can take just one path. For example,
// appending by code consumes the message, it cannot also open a ticket.
export const intakeSource = source.extend({ token });
export const intakeStatus = intakeSource.extend({ ref: id });
const message = intakeSource.extend({
    messageId: id,
    fromBot: z.literal(false),
});
const text = z.string().trim().min(1).max(5000);
export const intakeCreate = message.extend({ text, replyRef: id, targetBotId: id.optional() });
export const intakeAppend = message.extend({ ref: id, text });
export const intakeCancel = message.extend({ ref: id });
export const intakeAck = z.strictObject({
    token,
    deliveryId: id,
    lease: id,
    state: z.enum(['sent', 'duplicate', 'unknown', 'failed', 'stale-route']),
});
//# sourceMappingURL=intake.js.map