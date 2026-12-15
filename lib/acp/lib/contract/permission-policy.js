/** Snapshot the provider result once. Malformed integrations must fail closed. */
export function readExternalPolicyDecision(value) {
    const fields = typeof value === 'object' && value !== null ? value : undefined;
    const decision = fields === undefined ? value : Object.hasOwn(fields, 'decision') ? fields.decision : undefined;
    const reason = fields?.reason;
    if ((decision !== 'allow-once' &&
        decision !== 'deny-once' &&
        decision !== 'not-applicable' &&
        decision !== 'cancelled' &&
        decision !== 'failed') ||
        (reason !== undefined && typeof reason !== 'string'))
        return { decision: 'failed' };
    return reason === undefined ? { decision } : { decision, reason };
}
//# sourceMappingURL=permission-policy.js.map