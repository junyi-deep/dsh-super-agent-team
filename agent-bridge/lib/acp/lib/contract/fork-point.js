import { z } from 'zod';
const identifier = z.string().min(1).max(4096);
/** An Agent-owned position captured at a completed ACP prompt boundary. */
export const acpHistoryForkPointSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('cursor'), cursorId: identifier }),
    z.object({ kind: z.literal('codex-message'), messageId: identifier }),
]);
//# sourceMappingURL=fork-point.js.map