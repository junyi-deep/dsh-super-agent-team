import { randomUUID } from 'node:crypto';
import { isToolFileLabel } from "../../contract/tool-files.js";
import { maxProgramCalls } from "../../contract/program-calls.js";
import { plainToolRecord } from "../../agents/mcp-tool.js";
const PROGRAM_RECEIPT = 'zaimokuza.dsh/program-call';
/** A Host-only property: JSON received from an ACP peer cannot supply this symbol. */
export const hostProgramCalls = Symbol('dsh-acp-program-calls');
/** Each committed Host program may be identified by exactly one ACP call in this prompt. */
export class ProgramCallReceipts {
    issued = new Map();
    claimed = new Map();
    clear() {
        this.issued.clear();
        this.claimed.clear();
    }
    issue(rootCallId, events) {
        if (this.issued.size >= 256)
            return;
        // The native tree keeps first-appearance order when asynchronous result logging settles out of order.
        const children = new Map();
        let omitted = 0;
        for (const event of events) {
            if (event.type !== 'tool/ptc-dispatch-start' && event.type !== 'tool/ptc-dispatch')
                continue;
            if (event.data.rootCallId !== rootCallId)
                continue;
            const id = event.data.subCallId;
            if (!children.has(id)) {
                if (children.size >= maxProgramCalls) {
                    if (event.type === 'tool/ptc-dispatch')
                        omitted++;
                    continue;
                }
                children.set(id, undefined);
            }
            if (event.type === 'tool/ptc-dispatch-start')
                continue;
            const data = event.data;
            if (data.name.length > 128)
                return;
            const path = ['read', 'write', 'edit'].includes(data.name)
                ? (plainToolRecord(data.meta)?.path ?? plainToolRecord(data.arguments)?.file_path)
                : undefined;
            const file = typeof path === 'string' ? path.split(/[\\/]/).at(-1) : undefined;
            children.set(id, {
                parentCallId: data.parentCallId,
                callId: data.subCallId,
                name: data.name,
                ...(isToolFileLabel(file) && { file }),
                isError: data.isError,
                seq: event.seq,
                time: event.time,
            });
        }
        // Keep a connected prefix within the journal envelope, leaving space for
        // the root. A later settlement never displaces its earlier parent.
        const calls = [];
        let remaining = 12_288;
        for (const child of children.values()) {
            if (!child)
                return;
            remaining -= JSON.stringify(child).length + 1;
            if (remaining < 0) {
                omitted += children.size - calls.length;
                break;
            }
            calls.push(child);
        }
        if (calls.length === 0)
            return;
        const receipt = randomUUID();
        this.issued.set(receipt, { program: { rootCallId, calls, ...(omitted && { omitted }) } });
        return { [PROGRAM_RECEIPT]: receipt };
    }
    claim(toolCallId, rawOutput) {
        const payload = plainToolRecord(rawOutput);
        const result = payload?.error === null ? plainToolRecord(payload.result) : payload;
        const receipt = plainToolRecord(result?._meta)?.[PROGRAM_RECEIPT];
        if (!toolCallId || typeof receipt !== 'string')
            return;
        const entry = this.issued.get(receipt);
        if (!entry || (entry.claimedBy !== undefined && entry.claimedBy !== toolCallId))
            return;
        const prior = this.claimed.get(toolCallId);
        if (prior !== undefined && prior !== receipt)
            return;
        entry.claimedBy = toolCallId;
        this.claimed.set(toolCallId, receipt);
        return entry.program;
    }
}
//# sourceMappingURL=program-call-receipts.js.map