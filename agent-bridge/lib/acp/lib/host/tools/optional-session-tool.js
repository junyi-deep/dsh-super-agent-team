/** A new registration per activation keeps previously captured tool steps revoked after a toggle. */
export function watchSessionTool(owner, scope, enabled, mount) {
    let active;
    let generation = 0;
    const refresh = async () => {
        if (enabled() === Boolean(active))
            return;
        const activation = ++generation;
        if (active) {
            const previous = active;
            active = undefined;
            await previous.dispose();
        }
        else {
            const fiber = scope.plugin((child) => mount(child, () => child.fiber.uid !== null && generation === activation && enabled()));
            active = fiber;
            await fiber;
        }
    };
    scope.effect(() => owner.on('loader/volatile-update', refresh));
    return refresh();
}
//# sourceMappingURL=optional-session-tool.js.map