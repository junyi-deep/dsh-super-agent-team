/** Borrow the same step used to assemble the model's request and execute its calls. */
export function installStepToolAdmissions(ctx) {
    const candidates = new WeakMap();
    const admissions = new WeakMap();
    const sessions = new WeakMap();
    let closed = false;
    ctx.effect(() => () => {
        closed = true;
    });
    ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
        const assembly = await next();
        const { agent, scope, toolStep, signal, modelSelection } = context;
        // Diagnostic assemblies have no admission and must not overwrite a running step.
        if (!closed &&
            agent !== undefined &&
            scope === agent &&
            toolStep?.agent === agent &&
            signal !== undefined &&
            modelSelection !== undefined) {
            candidates.set(agent, { toolStep, signal, modelSelection });
        }
        return assembly;
    });
    ctx.on('agent/pre-step', async ({ agent, signal, modelSelection, turn, step }, next) => {
        const candidate = candidates.get(agent);
        candidates.delete(agent);
        const decision = await next();
        if (closed ||
            decision.kind !== 'enter' ||
            signal.aborted ||
            candidate?.signal !== signal ||
            candidate.modelSelection !== modelSelection)
            return decision;
        let active = false;
        const admission = {
            agent,
            toolStep: candidate.toolStep,
            signal,
            turn,
            step,
            isActive: () => !closed && active && !signal.aborted && admissions.get(agent) === admission,
        };
        admissions.set(agent, admission);
        sessions.set(agent.session, {
            admission,
            setActive(value) {
                active = value;
            },
        });
        return decision;
    });
    ctx.on('session/event', (session, event) => {
        const entry = sessions.get(session);
        if (entry === undefined)
            return;
        if (event.type !== 'step/start' && event.type !== 'step/end')
            return;
        if (event.data.turn === entry.admission.turn && event.data.step === entry.admission.step) {
            // Start is committed only after every pre-step hook accepted the proposal.
            entry.setActive(event.type === 'step/start');
        }
    });
    ctx.on('agent/status', ({ agent, status }) => {
        if (status !== 'idle')
            return;
        candidates.delete(agent);
        sessions.get(agent.session)?.setActive(false);
    });
    ctx.on('agent/disposed', ({ agent }) => {
        candidates.delete(agent);
        admissions.delete(agent);
        sessions.delete(agent.session);
    });
    return (agent) => (closed ? undefined : admissions.get(agent));
}
//# sourceMappingURL=step-tool-admissions.js.map