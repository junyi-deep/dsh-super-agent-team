import { currentProjections } from "../composition/current-projections.js";
import { createHash } from 'node:crypto';
import { redactSecretText } from "../../domain/policy/events.js";
import { captureSubagentTree, localSubagentIdentity } from "./tree.js";
function messageText(message) {
    const text = [];
    for (const block of message.content) {
        if (block.type !== 'text')
            return undefined;
        text.push(block.text);
    }
    return text.join('\n').trim() || undefined;
}
function taskSource(message) {
    const { kind } = message.source;
    return kind === 'user' || kind === 'agent-message' || kind === 'team-message';
}
function renderTask(messages, role, parentGoal) {
    const entries = [];
    for (const message of messages.filter(taskSource)) {
        const text = messageText(message);
        if (text === undefined)
            return undefined;
        entries.push({ role: role(message), text: redactSecretText(text) });
    }
    if (!entries.some((entry) => entry.role !== 'reference'))
        return undefined;
    if (!parentGoal && entries.length === 1 && entries[0].role === 'user')
        return entries[0].text;
    const goal = parentGoal && messageText(parentGoal);
    if (parentGoal && !goal)
        return undefined;
    // Serialize each source separately so untrusted content cannot manufacture another entry.
    return JSON.stringify({ ...(goal ? { parentUserGoal: redactSecretText(goal) } : {}), currentInputs: entries });
}
const baseRole = (message) => (message.source.kind === 'user' ? 'user' : 'reference');
export function approvalReviewInput(messages, model, capture) {
    return { task: () => renderTask(messages, baseRole), model, ...(capture && { capture }) };
}
function promptDigest(text) {
    return createHash('sha256').update(text).digest('hex');
}
function spawnPrompt(args) {
    try {
        return JSON.parse(args)?.prompt;
    }
    catch {
        return undefined;
    }
}
function childName(meta) {
    if (typeof meta !== 'object' || meta === null || !('kind' in meta) || meta.kind !== 'activation')
        return undefined;
    return 'name' in meta && typeof meta.name === 'string' ? meta.name : undefined;
}
/** Correlate only work observed within the current Host's live Agent turns. Never scan parent history. */
export class ApprovalReviewIntents {
    ctx;
    enabled = false;
    turns = new WeakMap();
    children = new WeakMap();
    constructor(ctx) {
        this.ctx = ctx;
        ctx.on('session/event', (session, event) => {
            if (this.enabled && session.isOwnSeq(event.seq))
                this.observe(session, event);
        });
        ctx.effect(() => () => this.setEnabled(false));
    }
    setEnabled(enabled) {
        if (this.enabled === enabled)
            return;
        this.enabled = enabled;
        this.turns = new WeakMap();
        this.children = new WeakMap();
    }
    observe(session, event) {
        if (event.type === 'turn/start') {
            const turn = {
                number: event.data.turn,
                revision: 0,
                identity: Symbol(),
                messages: new Map(),
                calls: new Map(),
                children: new Map(),
            };
            this.turns.set(session, turn);
            const agent = this.ctx.get('agents', false)?.get(session.header.id);
            const child = agent && this.children.get(agent);
            if (child)
                child.firstTurn ??= turn.identity;
            return;
        }
        if (event.type === 'team/task' && String(event.data.teamId) === String(session.header.id)) {
            const owner = event.data.task.ownerId;
            const member = owner && this.ctx.get('agents', false)?.get(owner);
            const row = member && this.children.get(member);
            if (row)
                row.boardWork = true;
            return;
        }
        const turn = this.turns.get(session);
        if (!turn)
            return;
        if (event.type === 'turn/end') {
            this.turns.delete(session);
        }
        else if (event.type === 'user/message' && taskSource(event.data)) {
            const input = event.data;
            turn.revision++;
            turn.messages.set(input.id, input);
            // A second user/peer assignment makes attribution to one earlier parent input ambiguous.
            turn.userGoal =
                turn.revision === 1 &&
                    input.source.kind === 'user' &&
                    (session.header.origin !== 'subagent' || ('rpcId' in input.source && typeof input.source.rpcId === 'string'))
                    ? input
                    : null;
        }
        else if (event.type === 'subagent/catalog' && event.data.version === 3 && event.data.mode === 'continuable') {
            const child = this.ctx.get('agents', false)?.get(event.data.childId);
            if (child && child.session.header.parentSession === session.header.id) {
                turn.children.set(event.data.name, { seq: event.seq, child });
                this.children.set(child, { firstTurn: this.turns.get(child.session)?.identity });
            }
        }
        else if (event.type === 'tool/call' && event.data.name === 'subagent' && event.data.turn === turn.number) {
            const finish = this.spawnResult(session, event.data.turn, event.seq + 1, spawnPrompt(event.data.arguments));
            if (finish)
                turn.calls.set(event.seq, { id: event.data.callId, finish });
        }
        else if (event.type === 'tool/result') {
            const sourceSeq = event.sourceEventSeqs?.length === 1 ? event.sourceEventSeqs[0] : undefined;
            if (sourceSeq === undefined)
                return;
            const call = turn.calls.get(sourceSeq);
            turn.calls.delete(sourceSeq);
            if (call && !event.data.message.isError && call.id === event.data.message.source.callId)
                call.finish(event.data.meta);
        }
    }
    /** An ACP bridge uses the verified single tools.execute result; a native call uses its sourceEventSeqs. */
    spawnResult(session, turnNumber, fromSeq, prompt) {
        const turn = this.turns.get(session);
        const goal = turn?.userGoal;
        if (typeof prompt !== 'string' || !prompt.trim() || !goal || turn.number !== turnNumber)
            return undefined;
        const parent = this.ctx.get('agents', false)?.get(session.header.id);
        if (!parent || parent.session !== session)
            return undefined;
        const digest = promptDigest(prompt);
        const stillOwns = () => this.turns.get(session) === turn &&
            turn.userGoal === goal &&
            this.ctx.get('agents', false)?.get(parent.id) === parent;
        return (meta) => {
            const name = childName(meta);
            const entry = name && turn.children.get(name);
            if (!entry || entry.seq < fromSeq || !stillOwns())
                return;
            const row = this.children.get(entry.child);
            if (row)
                row.origin = { parent: new WeakRef(parent), turn: turn.identity, inputId: goal.id, promptDigest: digest };
        };
    }
    capture(sessionId, owner, inputs) {
        if (!this.enabled)
            return undefined;
        const agents = this.ctx.get('agents', false);
        const child = agents?.get(sessionId);
        if (!agents || !child || child.session !== owner)
            return { task: () => undefined, current: () => true };
        if (child.session.header.origin !== 'subagent')
            return undefined;
        try {
            return this.captureDelegation(child, inputs);
        }
        catch {
            // A retired tree or corrupt team projection cannot supply authorization. The original card remains usable.
            return { task: () => undefined, current: () => true };
        }
    }
    captureDelegation(child, inputs) {
        const agents = this.ctx.get('agents', false);
        const directParent = child.session.header.parentSession;
        const parent = directParent && agents?.get(directParent);
        const tree = captureSubagentTree(this.ctx, child);
        const turn = this.turns.get(child.session);
        const identity = localSubagentIdentity(this.ctx, child);
        const hasLiveParent = () => !!(parent &&
            tree &&
            identity?.mode === 'continuable' &&
            localSubagentIdentity(this.ctx, child)?.seq === identity.seq &&
            this.ctx.get('subagents', false)?.rootOf(parent) === tree.root &&
            currentProjections(this.ctx.get('sessionProjections', false), parent.session, [
                'subagentCatalog',
            ])?.subagentCatalog?.some((entry) => entry.id === child.id && entry.mode === identity.mode));
        const verified = !!(tree && tree.root !== child && hasLiveParent());
        const classify = (input) => {
            const recorded = turn?.messages.get(input.id);
            if (!recorded ||
                JSON.stringify(recorded.source) !== JSON.stringify(input.source) ||
                JSON.stringify(recorded.content) !== JSON.stringify(input.content))
                return 'reference';
            if (input.source.kind === 'user')
                return 'rpcId' in input.source && typeof input.source.rpcId === 'string' ? 'user' : 'reference';
            if (!verified)
                return 'reference';
            if (input.source.kind === 'agent-message' && input.source.senderSessionId === parent?.id)
                return 'parent';
            if (input.source.kind === 'team-message' &&
                input.source.senderId === parent?.id &&
                String(input.source.teamId) === String(tree?.root.id) &&
                this.ctx.get('agentTeams', false)?.isEnabled(child))
                return 'parent';
            return 'reference';
        };
        const roles = inputs.filter(taskSource).map(classify);
        const hasParent = roles.includes('parent');
        if (!verified || !turn || !tree || !parent)
            return { task: () => undefined, current: () => true };
        const revision = turn.revision;
        const row = this.children.get(child);
        const taskRevisions = () => {
            const teams = this.ctx.get('agentTeams', false);
            if (!teams?.isEnabled(child))
                return undefined;
            return teams
                .listTasks(child)
                .filter((t) => t.ownerId === child.id && t.status !== 'completed' && t.status !== 'deleted')
                .map((t) => [t.id, t.revision].join(':'))
                .join(',');
        };
        const claims = taskRevisions();
        const readGoal = () => {
            const origin = row?.origin;
            if (!hasParent ||
                claims ||
                row?.boardWork ||
                !origin ||
                row.firstTurn !== turn.identity ||
                revision !== 1 ||
                origin.parent.deref() !== parent ||
                !inputs.some((input) => input.source.kind === 'agent-message' &&
                    classify(input) === 'parent' &&
                    input.content.some((block) => block.type === 'text' && promptDigest(block.text) === origin.promptDigest)))
                return undefined;
            const parentTurn = this.turns.get(parent.session);
            return parentTurn?.identity === origin.turn && parentTurn.userGoal?.id === origin.inputId
                ? parentTurn.userGoal
                : undefined;
        };
        const goal = readGoal();
        const current = () => {
            try {
                return (tree.current() &&
                    hasLiveParent() &&
                    agents?.get(parent.id) === parent &&
                    this.turns.get(child.session) === turn &&
                    revision === turn.revision &&
                    claims === taskRevisions() &&
                    readGoal() === goal);
            }
            catch {
                return false;
            }
        };
        // Steering can resubmit the original delegation alongside a new note. Once its user constraint
        // was known, another input cannot turn that same delegation into broader authorization.
        const initialInput = turn.messages.keys().next().value;
        const lostGoal = hasParent &&
            !goal &&
            row?.origin &&
            row.firstTurn === turn.identity &&
            inputs.some((input) => input.id === initialInput);
        const task = lostGoal ? undefined : renderTask(inputs, classify, goal);
        return { task: () => (current() ? task : undefined), current };
    }
}
//# sourceMappingURL=approval-intent.js.map