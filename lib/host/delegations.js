import { z } from 'zod';
const nativeId = z.string().regex(/^[a-zA-Z0-9_-]{6,160}$/);
const text = z.string().trim().min(1);
const codex = z.object({
    rawInput: z.object({
        senderThreadId: nativeId,
        receiverThreadIds: z.array(nativeId),
        prompt: text.nullable(),
        agentsStates: z.record(nativeId, z.object({ status: z.string(), message: z.string().nullable() })),
    }),
});
const opencode = z.object({
    rawInput: z.object({ description: text, prompt: text, subagent_type: text }),
    rawOutput: z.object({
        output: text,
        metadata: z.object({ parentSessionId: nativeId, sessionId: nativeId, truncated: z.boolean().optional() }),
    }),
});
// Only accept confirmed outcomes from the bound parent. Never infer lineage from
// assistant text or a title, or promote a successful spawn to task completion.
export function collect(provider, sid, binding, rows) {
    const latest = new Map();
    for (const row of rows) {
        if (row.kind !== 'tool' || row.dshSessionId !== sid || row.ownerDshSessionId !== sid)
            continue;
        if ((latest.get(row.activityId)?.revisionSeq ?? -1) < row.revisionSeq)
            latest.set(row.activityId, row);
    }
    const started = new Map();
    const complete = new Map();
    for (const row of [...latest.values()].sort((a, b) => a.revisionSeq - b.revisionSeq)) {
        if (row.status !== 'completed' || !row.rawDetail || !Number.isSafeInteger(row.time) || row.time <= 0)
            continue;
        let raw;
        try {
            raw = JSON.parse(row.rawDetail);
        }
        catch {
            continue;
        }
        if (provider === 'acp-codex') {
            const parsed = codex.safeParse(raw);
            if (!parsed.success)
                continue;
            const input = parsed.data.rawInput;
            if (input.senderThreadId !== binding)
                continue;
            for (const id of input.receiverThreadIds) {
                if (id === binding)
                    continue;
                if (row.presentation === 'spawnAgent' && input.prompt)
                    started.set(id, { task: input.prompt, start: row.time });
                const prior = started.get(id), state = input.agentsStates[id];
                if (!prior ||
                    !['spawnAgent', 'wait', 'waitAgent'].includes(row.presentation) ||
                    state?.status !== 'completed' ||
                    !state.message?.trim() ||
                    row.time < prior.start ||
                    complete.has(id))
                    continue;
                complete.set(id, {
                    ...prior,
                    nativeId: id,
                    label: 'Codex · ' + prior.task.slice(0, 68),
                    result: state.message,
                    end: row.time,
                });
            }
        }
        else if (provider === 'acp-opencode') {
            const parsed = opencode.safeParse(raw);
            if (!parsed.success)
                continue;
            const { rawInput: input, rawOutput: output } = parsed.data;
            const { parentSessionId, sessionId, truncated } = output.metadata;
            if (parentSessionId !== binding || sessionId === binding || truncated || complete.has(sessionId))
                continue;
            const match = /^<task id="([a-zA-Z0-9_-]+)" state="completed">\s*<task_result>([\s\S]+?)<\/task_result>\s*<\/task>$/.exec(output.output);
            if (!match || match[1] !== sessionId || !match[2]?.trim())
                continue;
            complete.set(sessionId, {
                nativeId: sessionId,
                label: 'OpenCode · ' + input.description,
                task: input.prompt,
                result: match[2].trim(),
                start: row.time,
                end: row.time,
            });
        }
    }
    return [...complete.values()];
}
export function cleanReport(value) {
    return value
        .replace(/\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[a-zA-Z0-9_-]{12,}/g, '[redacted]')
        .replace(/(\b(?:bearer|api[_-]?key|token|password|secret)["']?\s*[:=]?\s*["']?)[\w.+/=-]{10,}/gi, '$1[redacted]')
        .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[redacted]');
}
//# sourceMappingURL=delegations.js.map