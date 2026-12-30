/** Codex sends connection-wide snapshots, with no session or request ID.
 * Retain only bounded matching fields during one unambiguous prompt. */
export class PromptQuotaWindows {
    pending = 0;
    meters;
    begin() {
        this.meters = ++this.pending === 1 ? [] : undefined;
    }
    end() {
        this.pending--;
        this.invalidate();
    }
    invalidate() {
        this.meters = undefined;
    }
    replace({ pools }) {
        if (!this.meters)
            return;
        // Never merge snapshots. An empty or ambiguous replacement clears earlier evidence.
        this.meters = [];
        if (pools.length > 64 || new Set(pools.map((p) => p.poolId)).size !== pools.length)
            return;
        for (const { poolId, state, meters } of pools) {
            if (state !== 'exhausted' || !poolId || poolId.length > 128 || meters.length > 8)
                continue;
            if (new Set(meters.map((m) => m.meterId)).size !== meters.length)
                continue;
            for (const { meterId, window, status, resetsAt, usedPercent } of meters) {
                if (!meterId || meterId.length > 128 || (window !== 'PT5H' && window !== 'P7D'))
                    continue;
                if (status !== 'exceeded' || (usedPercent != null && usedPercent < 100))
                    continue;
                // Codex serializes UTC instants. Round-trip to reject normalized invalid dates.
                if (!resetsAt || (resetsAt.length !== 20 && resetsAt.length !== 24))
                    continue;
                const time = Date.parse(resetsAt);
                if (!(time > 0 && time < Date.UTC(2100, 0, 1)))
                    continue;
                const iso = new Date(time).toISOString();
                if (resetsAt !== iso && resetsAt !== iso.replace('.000Z', 'Z'))
                    continue;
                this.meters.push({ poolId, meterId, resetsAt, window });
            }
        }
    }
    match({ code, data }) {
        if (code !== -32003 || !data || typeof data !== 'object' || Array.isArray(data))
            return;
        const { poolId, meterId, resetsAt } = data;
        return this.meters?.find((m) => m.poolId === poolId && m.meterId === meterId && m.resetsAt === resetsAt)?.window;
    }
}
//# sourceMappingURL=quota-window.js.map