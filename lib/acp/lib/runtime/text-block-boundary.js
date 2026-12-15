/** Delimit generated text blocks for consumers that concatenate adjacent block content. */
export const generatedContextSeparator = '\n\n';
export const hostInstructionsLead = 'Current host instructions (replace earlier host instructions for this request). Use only tools available in your agent; these instructions do not add tools or grant permissions.';
export function generatedContextBlock(text) {
    return `${generatedContextSeparator}${text}${generatedContextSeparator}`;
}
//# sourceMappingURL=text-block-boundary.js.map