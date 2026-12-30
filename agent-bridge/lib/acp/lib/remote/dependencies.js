import { ACP_SUBPROCESS_UNAVAILABLE_MESSAGE } from "../runtime/process/subprocess.js";
import { queryExecutableVersion } from "../runtime/process/executable-version.js";
import { supportsLocalApprovalReview } from "../contract/approval-review.js";
/** Resolve optional Host services once, before constructing the Remote readers. */
export function resolveRemoteDependencies(deps) {
    const subprocess = deps.subprocess ?? { ok: false, message: ACP_SUBPROCESS_UNAVAILABLE_MESSAGE };
    const checkExecutable = deps.checkExecutable ??
        (subprocess.ok
            ? (command, searchEnv, signal) => subprocess.seam.resolveExecutable(command, searchEnv, signal).then(() => true, () => false)
            : () => Promise.resolve(false));
    const queryVersion = deps.queryVersion ??
        (subprocess.ok
            ? (command, searchEnv, signal) => queryExecutableVersion(subprocess.seam, command, searchEnv, signal)
            : () => Promise.resolve(null));
    return {
        subprocess,
        nativeForkScope: deps.nativeForkScope,
        nativeForkUnsupported: deps.nativeForkUnsupported,
        handoff: deps.handoff,
        selectBlankSessionModel: deps.selectBlankSessionModel,
        restoreHandoffSource: deps.restoreHandoffSource,
        nativeFork: deps.nativeFork,
        retryModelSwitchInput: deps.retryModelSwitchInput,
        registry: deps.registry,
        approvalChildren: deps.approvalChildren,
        teamManagement: deps.teamManagement,
        hostCompatible: deps.hostCompatible ?? (() => true),
        hostVersion: deps.hostVersion ?? (() => undefined),
        checkExecutable,
        queryVersion,
        listLiveSessions: deps.listLiveSessions ?? null,
        backendFacts: deps.backendFacts ?? null,
        bindingFacts: deps.bindingFacts ?? null,
        recoveryStateStore: deps.recoveryStateStore ?? null,
        recoveryAdapter: deps.recoveryAdapter ?? null,
        agentSessionControl: deps.agentSessionControl ?? null,
        agentSessionChanges: deps.agentSessionChanges ?? null,
        auditTimeline: deps.auditTimeline ?? null,
        activityTimeline: deps.activityTimeline ?? null,
        sessionDeletion: deps.sessionDeletion,
        ownedSessionReadGate: deps.ownedSessionReadGate ?? deps.activityAccess ?? null,
        activityReadStatus: deps.activityReadStatus ?? null,
        projectedSubagentIds: deps.projectedSubagentIds ?? null,
        imageInputAvailable: deps.imageInputAvailable ?? false,
        localAiReview: subprocess.ok && subprocess.seam.localExecution === true && supportsLocalApprovalReview(process.platform),
    };
}
//# sourceMappingURL=dependencies.js.map