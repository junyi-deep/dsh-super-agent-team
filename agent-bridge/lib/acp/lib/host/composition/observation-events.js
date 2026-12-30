import { SessionLogOffset } from '@deepseek-ai/dsh-session';
export function observedLength(cut) {
    return Number(cut.cursor) + 1;
}
/** A retained observation pins the cursor, but its live data view can keep growing.
 * Read [from, to) while the caller still holds the lease, including cold repairs. */
export async function readObservedEvents(cut, from = 0, to = observedLength(cut)) {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from > to || to > observedLength(cut))
        throw new RangeError('Invalid DSH observation range');
    if (from === to)
        return [];
    const events = await cut.data.readEvents(SessionLogOffset(from), SessionLogOffset(to));
    if (events.length !== to - from)
        throw new Error('Incomplete DSH observation range');
    return events;
}
//# sourceMappingURL=observation-events.js.map