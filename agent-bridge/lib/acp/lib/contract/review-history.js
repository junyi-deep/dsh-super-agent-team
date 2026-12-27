export const REVIEW_HISTORY_PAGE_SIZE = 30;
const reviewOperations = [
    'read',
    'edit',
    'delete',
    'move',
    'search',
    'execute',
    'think',
    'fetch',
    'switch_mode',
    'other',
];
export function reviewOperation(value) {
    return reviewOperations.find((kind) => kind === value);
}
//# sourceMappingURL=review-history.js.map