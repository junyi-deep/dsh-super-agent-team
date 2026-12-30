import { Buffer } from 'node:buffer';
import { isAutoResumeMessage, isShareViewerMessage } from "../../contract/message-source.js";
import { isSkillLoader } from "./host-system-prompt.js";
import { currentModelContextSnapshots } from "./model-context-snapshots.js";
import { generatedContextBlock, hostInstructionsLead, generatedContextSeparator, } from "../../runtime/text-block-boundary.js";
/** A prompt block that cannot be represented by the negotiated ACP bridge. */
export class AcpPromptContentError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AcpPromptContentError';
    }
}
/** Resolve the route from the final tool presentation for the current request. */
export function skillRouteForTools(tools) {
    const direct = tools?.filter((tool) => tool.name === 'skill') ?? [];
    if (direct.length)
        return direct.length === 1 && isSkillLoader(direct[0]) ? 'direct' : 'disabled';
    return tools?.filter((tool) => tool.name === 'run_code').length === 1 ? 'ptc' : 'disabled';
}
/**
 * Restore DSH-owned instructions only when explicitly creating a blank remote
 * session. The frozen request projection is authoritative: retain its ordered
 * baseline, replacement and removal messages without reading shadowed history
 * or replaying ordinary users. Already admitted messages are excluded.
 */
export function reboundAgentInstructions(admitted, projected) {
    const seen = new Set(admitted.map((message) => String(message.id)));
    const instructions = [];
    const eligible = projected.filter((message) => {
        if (message.role !== 'user' || typeof message.id !== 'string' || message.id.length === 0)
            return false;
        const source = message.source;
        return (typeof source === 'object' &&
            source !== null &&
            'kind' in source &&
            source.kind === 'agent-instructions' &&
            'form' in source &&
            source.form === 'instructions' &&
            message.content.length > 0 &&
            message.content.every((block) => block.type === 'text' && typeof block.text === 'string'));
    });
    for (const message of eligible) {
        if (seen.has(String(message.id)))
            continue;
        seen.add(String(message.id));
        instructions.push(message);
    }
    return instructions;
}
const UNDELIVERED_HISTORY_MAX_CHARS = 60_000;
const UNDELIVERED_ENTRY_MAX_CHARS = 12_000;
/**
 * Conversation the Agent never received: turns answered by another plugin on
 * this route, or input from a first turn that failed before an Agent session
 * existed. Only for the first prompt of a session with no ACP history. Text is
 * carried as context; the newest entries win when the bound is reached.
 */
export function undeliveredHistoryText(admitted, projected) {
    const current = new Set(admitted.map((message) => String(message.id)));
    const entries = [];
    for (const message of projected) {
        if (message.role !== 'user' && message.role !== 'assistant')
            continue;
        if (message.role === 'user') {
            // A stale wakeup or a visitor input must not reappear as owner history
            // when the first ACP binding is created after an earlier failed turn.
            if (current.has(String(message.id)) || isAutoResumeMessage(message) || isShareViewerMessage(message))
                continue;
            // A request-only input has no durable source or place in conversation history.
            if (message.id === undefined || message.source === undefined)
                continue;
            // Keep the user's /name request, never a prior workspace's injected body,
            // stale dynamic state or a recall that has no fresh access decision. Use
            // DSH's producer-declared form, plus known names for older unformed records.
            const source = message.source;
            const form = 'form' in source ? source.form : undefined;
            if (form === 'instructions' || form === 'catalog' || form === 'snapshot' || form === 'recall')
                continue;
            if (['skill-invocation', 'session-reference', 'agent-instructions', 'runtime-context', 'skill-catalog'].includes(source.kind))
                continue;
        }
        const parts = [];
        for (const block of message.content) {
            if (block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '')
                parts.push(block.text);
            else if (block.type === 'image' || block.type === 'file')
                parts.push(`[${block.type} attachment not included]`);
        }
        if (parts.length === 0)
            continue;
        const text = parts.join('\n');
        entries.push(`[${message.role === 'user' ? 'User' : 'Assistant'}]\n${text.length > UNDELIVERED_ENTRY_MAX_CHARS ? `${text.slice(0, UNDELIVERED_ENTRY_MAX_CHARS)}… [truncated]` : text}`);
    }
    if (entries.length === 0)
        return undefined;
    const kept = [];
    let size = 0;
    for (const entry of entries.toReversed()) {
        if (size + entry.length > UNDELIVERED_HISTORY_MAX_CHARS && kept.length > 0)
            break;
        kept.unshift(entry);
        size += entry.length;
    }
    const omitted = entries.length - kept.length;
    return [
        'Earlier messages of this DSH conversation that were not delivered to you. They are context only; answer the current request that follows.',
        ...(omitted === 0 ? [] : [`[${String(omitted)} earlier message(s) omitted]`]),
        ...kept,
    ].join('\n\n');
}
const PTC_SKILL_ROUTE_NOTICE = 'For any instruction above to call `skill`, use only `tools.skill(...)` inside `run_code` through its generated SDK; do not call `skill` as a standalone tool. This note adds no tools or permissions.';
const DISABLED_SKILL_ROUTE_NOTICE = 'DSH Skill route for this request: no direct `skill` or PTC `run_code` entry point is available. Do not call either tool or rely on older DSH skill names.';
const UNAVAILABLE_SKILL_CATALOG_NOTICE = 'DSH Skill catalog is omitted because the `skill` tool is not available in this Agent scope; do not apply older DSH skill names.';
// Optional Host plugins extend the source union without becoming adapter dependencies.
function sourceKind(message) {
    return message.source.kind;
}
/**
 * Admission can include an older context than the effective session surface.
 * Only retain the last, valid copy in place. A replacement with a new ID can
 * still match, but ACP peers join adjacent text blocks differently, so use
 * the canonical prefix for multi-block copies across IDs.
 */
function currentInBandSnapshots(messages, snapshots) {
    const matched = new Map();
    for (const entry of currentModelContextSnapshots(messages)) {
        const current = snapshots.get(entry.source);
        if (current?.text !== entry.text || entry.id === undefined)
            continue;
        const index = messages.findLastIndex((message) => sourceKind(message) === entry.source);
        if (entry.id === current.id || messages[index]?.content.length === 1)
            matched.set(entry.source, index);
    }
    return matched;
}
/** Validate the image limits before accepting any attachment bytes. */
export function validImageLimits(limits) {
    const integers = [limits.maxImageBytes, limits.maxImagesPerMessage, limits.maxMessageImageBytes];
    return (integers.every((value) => Number.isSafeInteger(value) && value > 0) &&
        Array.isArray(limits.mediaTypes) &&
        limits.mediaTypes.every((value) => typeof value === 'string' && value.startsWith('image/')));
}
export async function toAcpPrompt(messages, options) {
    return (await prepareAcpPrompt(messages, options)).content;
}
/**
 * Validate all admitted messages before session setup. The runtime decides
 * whether this generated projection needs sending on the final connection.
 */
export async function prepareAcpPrompt(messages, options) {
    const skillRoute = options.skillRoute ?? 'direct';
    const snapshots = options.modelContextSnapshots ?? [];
    const skillCatalogAvailable = options.skillCatalogAvailable ?? snapshots.some((snapshot) => snapshot.source === 'skill-catalog');
    const skillCatalogReferenced = messages.some((message) => sourceKind(message) === 'skill-catalog') ||
        snapshots.some((snapshot) => snapshot.source === 'skill-catalog');
    const canDeliverSkillCatalog = skillCatalogAvailable && skillRoute !== 'disabled';
    const snapshotsByKind = new Map(snapshots
        .filter((snapshot) => snapshot.source !== 'skill-catalog' || canDeliverSkillCatalog)
        .map((snapshot) => [snapshot.source, snapshot]));
    const inBand = options.modelContextSnapshots === undefined ? undefined : currentInBandSnapshots(messages, snapshotsByKind);
    const admittedMessages = messages.filter((message, index) => {
        const kind = sourceKind(message);
        if (kind === 'skill-catalog' && !canDeliverSkillCatalog)
            return false;
        if (kind !== 'skill-catalog' && kind !== 'runtime-context')
            return true;
        return inBand === undefined || inBand.get(kind) === index;
    });
    const images = [];
    for (const message of admittedMessages) {
        for (const block of message.content) {
            if (block.type === 'image')
                images.push({ ref: block.attachment });
        }
    }
    if (images.length > 0) {
        if (!options.imageEnabled) {
            throw new AcpPromptContentError('dsh-acp: the ACP agent did not advertise image prompt support; the image was not sent');
        }
        const attachments = options.attachments;
        if (attachments === undefined) {
            throw new AcpPromptContentError('dsh-acp: DSH attachment storage is unavailable; the image was not sent');
        }
        if (!validImageLimits(attachments.imageLimits)) {
            throw new AcpPromptContentError('dsh-acp: DSH image limits are unavailable or invalid; the image was not sent');
        }
        const { imageLimits } = attachments;
        let declaredTotal = 0;
        for (const image of images) {
            const ref = image.ref;
            if (typeof ref.mediaType !== 'string' ||
                !ref.mediaType.startsWith('image/') ||
                !imageLimits.mediaTypes.includes(ref.mediaType) ||
                !Number.isSafeInteger(ref.bytes) ||
                ref.bytes < 0 ||
                ref.bytes > imageLimits.maxImageBytes) {
                throw new AcpPromptContentError('dsh-acp: an image declaration exceeds the configured DSH image limits; nothing was sent');
            }
            declaredTotal += ref.bytes;
            if (images.length > imageLimits.maxImagesPerMessage || declaredTotal > imageLimits.maxMessageImageBytes) {
                throw new AcpPromptContentError('dsh-acp: the prompt images exceed the configured DSH count or byte limits; nothing was sent');
            }
        }
    }
    const blocks = [];
    let imageIndex = 0;
    let actualTotal = 0;
    for (const message of admittedMessages) {
        const kind = sourceKind(message);
        const generatedModelContext = kind === 'runtime-context' || kind === 'skill-catalog' || kind === 'skill-invocation';
        const messageBlockStart = blocks.length;
        for (const block of message.content) {
            // Native settlement notices embed the child's whole assistant output. ACP has no
            // reasoning input block; keep the closing answer without promoting private thoughts to text.
            if (message.source.kind === 'subagent-settled' && block.type === 'reasoning')
                continue;
            if (block.type === 'text') {
                blocks.push({
                    type: 'text',
                    text: block.text,
                });
                continue;
            }
            if (block.type === 'image') {
                const attachments = options.attachments;
                const image = images[imageIndex++];
                if (attachments === undefined || image === undefined)
                    throw new AcpPromptContentError('dsh-acp: DSH attachment storage is unavailable; the image was not sent');
                options.signal.throwIfAborted();
                const stored = await attachments.readImage(block.attachment, options.signal);
                options.signal.throwIfAborted();
                const storedRecord = stored;
                const storedMediaType = storedRecord.ref?.mediaType;
                const storedBytes = storedRecord.ref?.bytes;
                const actual = storedRecord.data instanceof Uint8Array ? storedRecord.data.byteLength : -1;
                if (typeof storedMediaType !== 'string' ||
                    !Number.isSafeInteger(storedBytes) ||
                    actual < 0 ||
                    actual !== storedBytes ||
                    storedBytes !== block.attachment.bytes ||
                    storedMediaType !== block.attachment.mediaType ||
                    !storedMediaType.startsWith('image/') ||
                    !attachments.imageLimits.mediaTypes.includes(storedMediaType) ||
                    actual > attachments.imageLimits.maxImageBytes) {
                    throw new AcpPromptContentError('dsh-acp: stored image bytes or media type do not match the DSH declaration/limits; nothing was sent');
                }
                actualTotal += actual;
                if (actualTotal > attachments.imageLimits.maxMessageImageBytes) {
                    throw new AcpPromptContentError('dsh-acp: stored prompt images exceed the configured DSH byte limit; nothing was sent');
                }
                blocks.push({
                    type: 'image',
                    data: Buffer.from(storedRecord.data).toString('base64'),
                    mimeType: storedMediaType,
                });
                continue;
            }
            throw new AcpPromptContentError(`dsh-acp: cannot represent a "${block.type}" prompt block on the negotiated ACP connection; nothing was sent`);
        }
        if (kind === 'skill-catalog' && skillRoute === 'ptc')
            blocks.push({ type: 'text', text: generatedContextBlock(PTC_SKILL_ROUTE_NOTICE) });
        if (generatedModelContext && blocks.length > messageBlockStart) {
            blocks.splice(messageBlockStart, 0, { type: 'text', text: generatedContextSeparator });
            blocks.push({ type: 'text', text: generatedContextSeparator });
        }
    }
    if (blocks.length === 0) {
        throw new AcpPromptContentError('dsh-acp: the claimed message(s) carry no supported content; nothing to send to the ACP agent');
    }
    if (options.undeliveredHistory !== undefined) {
        const history = undeliveredHistoryText(admittedMessages, options.undeliveredHistory);
        if (history !== undefined)
            blocks.unshift({ type: 'text', text: generatedContextBlock(history) });
    }
    if (options.reboundAgentInstructions !== undefined) {
        const instructions = reboundAgentInstructions(admittedMessages, options.reboundAgentInstructions);
        const instructionBlocks = [];
        for (const message of instructions) {
            instructionBlocks.push({ type: 'text', text: generatedContextSeparator });
            for (const block of message.content) {
                if (block.type === 'text')
                    instructionBlocks.push({ type: 'text', text: block.text });
            }
            instructionBlocks.push({ type: 'text', text: generatedContextSeparator });
        }
        blocks.unshift(...instructionBlocks);
    }
    if (options.system !== undefined) {
        blocks.unshift({
            type: 'text',
            text: generatedContextBlock(hostInstructionsLead + '\n\n' + (options.system || 'No additional host instructions.')),
        });
    }
    const admittedBlockCount = blocks.length;
    if (inBand !== undefined) {
        const contextLines = ['runtime-context', 'skill-catalog']
            .map((kind) => {
            if (kind === 'skill-catalog' && !canDeliverSkillCatalog && skillCatalogReferenced)
                return '';
            const snapshot = snapshotsByKind.get(kind);
            if (snapshot === undefined) {
                return `${kind}: no current snapshot; do not apply older DSH ${kind === 'skill-catalog' ? 'skill names' : 'context'}.`;
            }
            if (inBand.has(kind))
                return `${kind}: supplied below.`;
            const route = kind === 'skill-catalog' && skillRoute === 'ptc' ? `\n\n${PTC_SKILL_ROUTE_NOTICE}` : '';
            return `[${kind}]\n${snapshot.text}${route}`;
        })
            .filter((line) => line !== '');
        blocks.unshift({
            type: 'text',
            text: generatedContextBlock([
                'Replace prior DSH runtime-context and skill-catalog with these snapshots. Tool access is unchanged:',
                ...contextLines,
            ].join('\n\n')),
        });
    }
    if (skillCatalogReferenced && !canDeliverSkillCatalog) {
        const notice = skillRoute === 'disabled' ? DISABLED_SKILL_ROUTE_NOTICE : UNAVAILABLE_SKILL_CATALOG_NOTICE;
        blocks.unshift({ type: 'text', text: generatedContextBlock(notice) });
    }
    if (options.modelContextSnapshots === undefined)
        return { content: blocks };
    // Stable across replacement message IDs. Include route availability because
    // revoking Skill or switching to PTC changes what the Agent may do.
    const key = JSON.stringify([
        skillRoute,
        skillCatalogReferenced,
        canDeliverSkillCatalog,
        Array.from(snapshotsByKind, ([source, { text }]) => [source, text]),
    ]);
    return { content: blocks, projection: { key, prefixLength: blocks.length - admittedBlockCount } };
}
//# sourceMappingURL=prompt-content.js.map