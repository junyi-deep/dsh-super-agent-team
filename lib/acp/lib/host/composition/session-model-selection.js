let selecting;
/** Agent.model.select emits synchronously. These plugin writes change only a session, never the profile. */
export function selectSessionModel(agent, selection) {
    const previous = selecting;
    selecting = agent.session;
    try {
        agent.model.select(selection);
    }
    finally {
        selecting = previous;
    }
}
export function isSessionOnlyModelSelection(session) {
    return selecting === session;
}
//# sourceMappingURL=session-model-selection.js.map