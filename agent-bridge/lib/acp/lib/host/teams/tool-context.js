import { captureSubagentTree, localSubagentIdentity } from "../subagent/tree.js";
/** Native tree identity survives Team toggles; tool availability stays Host-owned. */
export function createTeamToolContext(ctx, agent) {
    const tree = captureSubagentTree(ctx, agent);
    if (tree === undefined || (tree.root !== agent && localSubagentIdentity(ctx, agent) === undefined))
        return undefined;
    const membership = () => tree.current()
        ? { id: tree.root.id, root: tree.root, role: agent === tree.root ? 'lead' : 'teammate' }
        : undefined;
    return {
        membership,
        isLive: tree.current,
        isLeadReference: (value) => value === 'lead' || value === tree.root.id,
    };
}
//# sourceMappingURL=tool-context.js.map