import { Context } from '@deepseek-ai/cordis';
import { HostExecutionOwners } from "./host-execution-owners.js";
import { LocalSettlementOwner } from "./local-settlement.js";
import { UncommittedWithdrawals } from "../../persistence/uncommitted-withdrawals.js";
/** Survives adapter replacement; the Host root owns its final shutdown. */
export class AcpHostContinuity {
    uncommittedWithdrawals = new UncommittedWithdrawals();
    executionOwners = new HostExecutionOwners();
    settlements = new LocalSettlementOwner();
    leases = new Set();
    closing;
    accepting = true;
    /** Retain the actual resource cleanup, including cleanup started outside Host shutdown. */
    borrow(closeRegistry) {
        if (!this.accepting)
            throw new Error('ACP_HOST_CONTINUITY_CLOSED');
        let closing;
        const lease = {
            close: () => (closing ??= Promise.resolve()
                .then(closeRegistry)
                .finally(() => this.leases.delete(lease))),
        };
        this.leases.add(lease);
        return lease;
    }
    close() {
        if (this.closing !== undefined)
            return this.closing;
        this.accepting = false;
        this.settlements.beginShutdown();
        return (this.closing = (async () => {
            const failures = [];
            const registries = await Promise.allSettled([...this.leases].map((lease) => lease.close()));
            for (const result of registries)
                if (result.status === 'rejected')
                    failures.push(result.reason);
            // Retired runtimes can publish their last settlement while calls finish.
            try {
                await this.executionOwners.close();
            }
            catch (error) {
                failures.push(error);
            }
            try {
                await this.settlements.close();
            }
            catch (error) {
                failures.push(error);
            }
            try {
                await this.uncommittedWithdrawals.close();
            }
            catch (error) {
                failures.push(error);
            }
            if (failures.length > 0)
                throw new AggregateError(failures, 'ACP Host continuity cleanup failed');
        })());
    }
}
/** Use a named root service so Loader generations share the same explicit owner. */
export function ensureHostContinuity(ctx) {
    const root = ctx[Context.root];
    const existing = root.get('acpHostContinuity', false);
    if (existing !== undefined) {
        // Upgrade an already running Host whose continuity service came from an older plugin.
        if (!existing.uncommittedWithdrawals) {
            const withdrawals = new UncommittedWithdrawals();
            Object.assign(existing, { uncommittedWithdrawals: withdrawals });
            root.effect(() => () => withdrawals.close());
        }
        return existing;
    }
    const owner = new AcpHostContinuity();
    root.effect(function* () {
        const withdraw = root.provide('acpHostContinuity', owner);
        yield withdraw;
        yield root.effect(() => async () => {
            // Withdrawal can await consumers, so first drive and join their exact cleanup leases.
            // A failed cleanup must still withdraw the service; serial effects skip later work on rejection.
            try {
                await owner.close();
            }
            finally {
                await withdraw();
            }
        });
    });
    return owner;
}
//# sourceMappingURL=host-continuity.js.map