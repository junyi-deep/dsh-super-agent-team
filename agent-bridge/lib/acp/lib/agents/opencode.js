import { isDeepStrictEqual } from 'node:util';
import { ACP_CONFIG_IDENTIFIER_MAX } from "../contract/config-options.js";
export function isOpenCodePeer(agentName) {
    return agentName === 'OpenCode';
}
/** A member can mark the request envelope or any update of the same tool call. */
export function isOpenCodeChildPermission(agentName, ...metadata) {
    return (isOpenCodePeer(agentName) && metadata.some((meta) => meta != null && Object.hasOwn(meta, 'opencode/child-session')));
}
function object(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : undefined;
}
/** Only read numeric limits and input modalities for the exact advertised ids.
 * Other OpenCode settings can include credentials and never leave this function. */
export function openCodeInlineModelFacts(content, models) {
    const result = new Map();
    if (!content || content.length > 1_048_576)
        return result;
    let config;
    try {
        config = JSON.parse(content);
    }
    catch {
        return result;
    }
    const providers = object(object(config)?.provider);
    if (!providers)
        return result;
    for (const id of models) {
        const boundary = id.indexOf('/');
        if (id.length > ACP_CONFIG_IDENTIFIER_MAX || boundary < 1)
            continue;
        const provider = object(providers[id.slice(0, boundary)]);
        const model = object(object(provider?.models)?.[id.slice(boundary + 1)]);
        const context = object(model?.limit)?.context;
        const inputs = object(model?.modalities)?.input;
        const modalities = Array.isArray(inputs) && inputs.length > 0 && inputs.every((x) => typeof x === 'string') ? inputs : undefined;
        if (model)
            result.set(id, {
                ...(typeof context === 'number' && Number.isSafeInteger(context) && context > 0 ? { context } : {}),
                ...(modalities ? { imageInput: modalities.includes('image') } : {}),
            });
    }
    return result;
}
/** OpenCode 2's question tool expands each prompt into a select and a custom
 * answer carrier. Recognize only its exact projection of the live tool input. */
export function isOpenCodeQuestion(agentName, request, tool) {
    if (!isOpenCodePeer(agentName) ||
        request.mode !== 'form' ||
        request._meta?.codex_approval_kind !== undefined ||
        !('toolCallId' in request) ||
        tool?.name !== 'question' ||
        request.toolCallId !== tool.toolCallId)
        return false;
    const input = tool.rawInput;
    if (typeof input !== 'object' || input === null || !('questions' in input) || !Array.isArray(input.questions))
        return false;
    const schema = request.requestedSchema;
    if (typeof schema !== 'object' || schema === null || !('properties' in schema))
        return false;
    const fields = schema.properties;
    if (typeof fields !== 'object' || fields === null || Array.isArray(fields))
        return false;
    const fieldCount = Object.keys(fields).length;
    if (fieldCount === 0 || fieldCount !== 2 * input.questions.length)
        return false;
    const properties = {};
    for (const [index, prompt] of input.questions.entries()) {
        if (typeof prompt?.header !== 'string' ||
            typeof prompt.question !== 'string' ||
            !Array.isArray(prompt.options) ||
            prompt.options.length === 0 ||
            !prompt.options.every((option) => typeof option?.label === 'string' && typeof option.description === 'string'))
            return false;
        const options = prompt.options.map((option) => ({
            const: option.label,
            title: option.label,
            description: option.description,
        }));
        const name = `q${index}`;
        const multi = prompt.multiple === true;
        properties[name] = {
            title: prompt.header,
            description: prompt.question,
            ...(multi ? { type: 'array', items: { anyOf: options } } : { type: 'string', oneOf: options }),
        };
        properties[`${name}_custom`] = {
            type: 'string',
            title: `${prompt.header} (other)`,
            description: multi ? 'Add your own answer' : 'Type your own answer',
        };
    }
    return isDeepStrictEqual(schema, { type: 'object', properties, required: [] });
}
//# sourceMappingURL=opencode.js.map