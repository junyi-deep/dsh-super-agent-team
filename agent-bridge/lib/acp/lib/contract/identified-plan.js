/** Journal keys for session-scoped plans are separate from all turn-anchored activity IDs. */
export const IDENTIFIED_PLAN_PREFIX = 'acp-plan-';
export function isIdentifiedPlanActivity(id) {
    return id.startsWith(IDENTIFIED_PLAN_PREFIX) && !id.includes(':');
}
//# sourceMappingURL=identified-plan.js.map