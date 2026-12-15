var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
import { AgentHealth } from "./health.js";
import { SessionJournal } from "./journal.js";
import { RemoteTeams } from "./teams.js";
import { RemoteAccess, validateSessionId } from "./access.js";
import { acpRemoteError, acpRemoteFailure, badRequest, preserveAcpFailure } from "./errors.js";
import { resolveRemoteDependencies } from "./dependencies.js";
import { AccountUsageService } from "./account/service.js";
import { Remote, RemoteError, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol';
import { SessionId } from '@deepseek-ai/dsh-session';
import { acpAgentIdFromRoute, acpRouteId, ACP_AGENT_ID_PATTERN } from "../domain/session/agent-config.js";
import { AcpClientError, publicAcpErrorMessage } from "../protocol/v1/errors.js";
import { AcpNativeForkError } from "../domain/session/native-fork-error.js";
let AcpRemoteService = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _handoff_decorators;
    let _selectBlankSessionModel_decorators;
    let _restoreHandoffSource_decorators;
    let _storageUsage_decorators;
    let _scheduleStorageCompaction_decorators;
    let _accountUsage_decorators;
    let _retryModelSwitchInput_decorators;
    let _nativeForkScope_decorators;
    let _nativeForkUnsupported_decorators;
    let _registerNativeFork_decorators;
    let _auditTimeline_decorators;
    let _activitySnapshot_decorators;
    let _activityCurrentPage_decorators;
    let _activityCurrentWindows_decorators;
    let _activityDetail_decorators;
    let _activityPage_decorators;
    let _activityFollow_decorators;
    let _teamMembers_decorators;
    let _teamInteraction_decorators;
    let _setTeamInteraction_decorators;
    let _approvalChildren_decorators;
    let _teamMemberModels_decorators;
    let _setTeamMemberModel_decorators;
    let _setTeamMemberMode_decorators;
    let _ownedProviderRoutes_decorators;
    let _projectedSubagentIds_decorators;
    let _health_decorators;
    let _agentSessionSnapshot_decorators;
    let _agentSessionFollow_decorators;
    let _setAgentSessionOption_decorators;
    let _clearAgentPreselection_decorators;
    let _recoverySnapshot_decorators;
    let _recoveryFollow_decorators;
    let _retryOriginal_decorators;
    let _rebindRecoveryBlank_decorators;
    let _backendOf_decorators;
    let _createdAgentSessions_decorators;
    let _boundSessions_decorators;
    let _recentApprovalReviews_decorators;
    return class AcpRemoteService extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _handoff_decorators = [Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })];
            _selectBlankSessionModel_decorators = [Remote({ resources: { session: (id) => SessionId(id) } })];
            _restoreHandoffSource_decorators = [Remote({ resources: { session: (id) => SessionId(id) } })];
            _storageUsage_decorators = [Remote];
            _scheduleStorageCompaction_decorators = [Remote];
            _accountUsage_decorators = [Remote];
            _retryModelSwitchInput_decorators = [Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })];
            _nativeForkScope_decorators = [Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })];
            _nativeForkUnsupported_decorators = [Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })];
            _registerNativeFork_decorators = [Remote({
                    resources: { session: (sessionId, sourceSessionId) => [SessionId(sessionId), SessionId(sourceSessionId)] },
                })];
            _auditTimeline_decorators = [Remote];
            _activitySnapshot_decorators = [Remote];
            _activityCurrentPage_decorators = [Remote];
            _activityCurrentWindows_decorators = [Remote];
            _activityDetail_decorators = [Remote];
            _activityPage_decorators = [Remote];
            _activityFollow_decorators = [Remote({ mode: 'stream' })];
            _teamMembers_decorators = [Remote({ resources: { session: (lead) => SessionId(lead) } })];
            _teamInteraction_decorators = [Remote({ resources: { session: (lead) => SessionId(lead) } })];
            _setTeamInteraction_decorators = [Remote({ resources: { session: (lead) => SessionId(lead) } })];
            _approvalChildren_decorators = [Remote({ resources: { session: (parent) => SessionId(parent) } })];
            _teamMemberModels_decorators = [Remote({ resources: { session: (lead, sessionId) => [SessionId(lead), SessionId(sessionId)] } })];
            _setTeamMemberModel_decorators = [Remote({ resources: { session: (lead, sessionId) => [SessionId(lead), SessionId(sessionId)] } })];
            _setTeamMemberMode_decorators = [Remote({ resources: { session: (lead, sessionId) => [SessionId(lead), SessionId(sessionId)] } })];
            _ownedProviderRoutes_decorators = [Remote('ownedProviderRoutes')];
            _projectedSubagentIds_decorators = [Remote('projectedSubagentIds')];
            _health_decorators = [Remote];
            _agentSessionSnapshot_decorators = [Remote];
            _agentSessionFollow_decorators = [Remote({
                    mode: 'stream',
                    resources: { session: (target) => SessionId(typeof target === 'string' ? target : target.sessionId) },
                })];
            _setAgentSessionOption_decorators = [Remote({ resources: { session: (target) => SessionId(typeof target === 'string' ? target : target.sessionId) } })];
            _clearAgentPreselection_decorators = [Remote({ resources: { session: (target) => SessionId(target.sessionId) } })];
            _recoverySnapshot_decorators = [Remote('recoverySnapshot')];
            _recoveryFollow_decorators = [Remote({ mode: 'stream' })];
            _retryOriginal_decorators = [Remote('retryOriginal')];
            _rebindRecoveryBlank_decorators = [Remote('rebindRecoveryBlank')];
            _backendOf_decorators = [Remote('backendOf')];
            _createdAgentSessions_decorators = [Remote({ resources: { session: (source) => SessionId(source) } })];
            _boundSessions_decorators = [Remote('boundSessions')];
            _recentApprovalReviews_decorators = [Remote({ resources: { session: (sessionId) => SessionId(sessionId) } })];
            __esDecorate(this, null, _handoff_decorators, { kind: "method", name: "handoff", static: false, private: false, access: { has: obj => "handoff" in obj, get: obj => obj.handoff }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _selectBlankSessionModel_decorators, { kind: "method", name: "selectBlankSessionModel", static: false, private: false, access: { has: obj => "selectBlankSessionModel" in obj, get: obj => obj.selectBlankSessionModel }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _restoreHandoffSource_decorators, { kind: "method", name: "restoreHandoffSource", static: false, private: false, access: { has: obj => "restoreHandoffSource" in obj, get: obj => obj.restoreHandoffSource }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _storageUsage_decorators, { kind: "method", name: "storageUsage", static: false, private: false, access: { has: obj => "storageUsage" in obj, get: obj => obj.storageUsage }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _scheduleStorageCompaction_decorators, { kind: "method", name: "scheduleStorageCompaction", static: false, private: false, access: { has: obj => "scheduleStorageCompaction" in obj, get: obj => obj.scheduleStorageCompaction }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _accountUsage_decorators, { kind: "method", name: "accountUsage", static: false, private: false, access: { has: obj => "accountUsage" in obj, get: obj => obj.accountUsage }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _retryModelSwitchInput_decorators, { kind: "method", name: "retryModelSwitchInput", static: false, private: false, access: { has: obj => "retryModelSwitchInput" in obj, get: obj => obj.retryModelSwitchInput }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _nativeForkScope_decorators, { kind: "method", name: "nativeForkScope", static: false, private: false, access: { has: obj => "nativeForkScope" in obj, get: obj => obj.nativeForkScope }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _nativeForkUnsupported_decorators, { kind: "method", name: "nativeForkUnsupported", static: false, private: false, access: { has: obj => "nativeForkUnsupported" in obj, get: obj => obj.nativeForkUnsupported }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _registerNativeFork_decorators, { kind: "method", name: "registerNativeFork", static: false, private: false, access: { has: obj => "registerNativeFork" in obj, get: obj => obj.registerNativeFork }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _auditTimeline_decorators, { kind: "method", name: "auditTimeline", static: false, private: false, access: { has: obj => "auditTimeline" in obj, get: obj => obj.auditTimeline }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _activitySnapshot_decorators, { kind: "method", name: "activitySnapshot", static: false, private: false, access: { has: obj => "activitySnapshot" in obj, get: obj => obj.activitySnapshot }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _activityCurrentPage_decorators, { kind: "method", name: "activityCurrentPage", static: false, private: false, access: { has: obj => "activityCurrentPage" in obj, get: obj => obj.activityCurrentPage }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _activityCurrentWindows_decorators, { kind: "method", name: "activityCurrentWindows", static: false, private: false, access: { has: obj => "activityCurrentWindows" in obj, get: obj => obj.activityCurrentWindows }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _activityDetail_decorators, { kind: "method", name: "activityDetail", static: false, private: false, access: { has: obj => "activityDetail" in obj, get: obj => obj.activityDetail }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _activityPage_decorators, { kind: "method", name: "activityPage", static: false, private: false, access: { has: obj => "activityPage" in obj, get: obj => obj.activityPage }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _activityFollow_decorators, { kind: "method", name: "activityFollow", static: false, private: false, access: { has: obj => "activityFollow" in obj, get: obj => obj.activityFollow }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _teamMembers_decorators, { kind: "method", name: "teamMembers", static: false, private: false, access: { has: obj => "teamMembers" in obj, get: obj => obj.teamMembers }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _teamInteraction_decorators, { kind: "method", name: "teamInteraction", static: false, private: false, access: { has: obj => "teamInteraction" in obj, get: obj => obj.teamInteraction }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setTeamInteraction_decorators, { kind: "method", name: "setTeamInteraction", static: false, private: false, access: { has: obj => "setTeamInteraction" in obj, get: obj => obj.setTeamInteraction }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _approvalChildren_decorators, { kind: "method", name: "approvalChildren", static: false, private: false, access: { has: obj => "approvalChildren" in obj, get: obj => obj.approvalChildren }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _teamMemberModels_decorators, { kind: "method", name: "teamMemberModels", static: false, private: false, access: { has: obj => "teamMemberModels" in obj, get: obj => obj.teamMemberModels }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setTeamMemberModel_decorators, { kind: "method", name: "setTeamMemberModel", static: false, private: false, access: { has: obj => "setTeamMemberModel" in obj, get: obj => obj.setTeamMemberModel }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setTeamMemberMode_decorators, { kind: "method", name: "setTeamMemberMode", static: false, private: false, access: { has: obj => "setTeamMemberMode" in obj, get: obj => obj.setTeamMemberMode }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _ownedProviderRoutes_decorators, { kind: "method", name: "ownedProviderRoutes", static: false, private: false, access: { has: obj => "ownedProviderRoutes" in obj, get: obj => obj.ownedProviderRoutes }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _projectedSubagentIds_decorators, { kind: "method", name: "projectedSubagentIds", static: false, private: false, access: { has: obj => "projectedSubagentIds" in obj, get: obj => obj.projectedSubagentIds }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _health_decorators, { kind: "method", name: "health", static: false, private: false, access: { has: obj => "health" in obj, get: obj => obj.health }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _agentSessionSnapshot_decorators, { kind: "method", name: "agentSessionSnapshot", static: false, private: false, access: { has: obj => "agentSessionSnapshot" in obj, get: obj => obj.agentSessionSnapshot }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _agentSessionFollow_decorators, { kind: "method", name: "agentSessionFollow", static: false, private: false, access: { has: obj => "agentSessionFollow" in obj, get: obj => obj.agentSessionFollow }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setAgentSessionOption_decorators, { kind: "method", name: "setAgentSessionOption", static: false, private: false, access: { has: obj => "setAgentSessionOption" in obj, get: obj => obj.setAgentSessionOption }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _clearAgentPreselection_decorators, { kind: "method", name: "clearAgentPreselection", static: false, private: false, access: { has: obj => "clearAgentPreselection" in obj, get: obj => obj.clearAgentPreselection }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _recoverySnapshot_decorators, { kind: "method", name: "recoverySnapshot", static: false, private: false, access: { has: obj => "recoverySnapshot" in obj, get: obj => obj.recoverySnapshot }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _recoveryFollow_decorators, { kind: "method", name: "recoveryFollow", static: false, private: false, access: { has: obj => "recoveryFollow" in obj, get: obj => obj.recoveryFollow }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _retryOriginal_decorators, { kind: "method", name: "retryOriginal", static: false, private: false, access: { has: obj => "retryOriginal" in obj, get: obj => obj.retryOriginal }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _rebindRecoveryBlank_decorators, { kind: "method", name: "rebindRecoveryBlank", static: false, private: false, access: { has: obj => "rebindRecoveryBlank" in obj, get: obj => obj.rebindRecoveryBlank }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _backendOf_decorators, { kind: "method", name: "backendOf", static: false, private: false, access: { has: obj => "backendOf" in obj, get: obj => obj.backendOf }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _createdAgentSessions_decorators, { kind: "method", name: "createdAgentSessions", static: false, private: false, access: { has: obj => "createdAgentSessions" in obj, get: obj => obj.createdAgentSessions }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _boundSessions_decorators, { kind: "method", name: "boundSessions", static: false, private: false, access: { has: obj => "boundSessions" in obj, get: obj => obj.boundSessions }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _recentApprovalReviews_decorators, { kind: "method", name: "recentApprovalReviews", static: false, private: false, access: { has: obj => "recentApprovalReviews" in obj, get: obj => obj.recentApprovalReviews }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        storage = __runInitializers(this, _instanceExtraInitializers);
        healthReader;
        recentReviews;
        createdSessions;
        accounts;
        resolved;
        recoveryOperations = new Set();
        constructor(ctx, deps) {
            super(ctx, 'dshAcp');
            this.satNativeCommands = 1;
            this.storage = deps.storage;
            this.resolved = resolveRemoteDependencies(deps);
            this.createdSessions = deps.createdSessions;
            this.accounts = new AccountUsageService(this.resolved.subprocess, () => deps.registry.agents(), process.platform, deps.registry.registeredProviderGenerations);
            ctx.effect(() => () => this.accounts.close());
            this.healthReader = new AgentHealth(this.resolved);
            this.recentReviews = deps.recentApprovalReviews;
            ctx.effect(() => () => this.healthReader.close());
        }
        // Cordis scopes this.ctx to the active Gateway invocation; it must be read on the method receiver.
        get access() {
            return new RemoteAccess(this.ctx, this.resolved.ownedSessionReadGate);
        }
        get journal() {
            return new SessionJournal(this.resolved, this.access);
        }
        get teams() {
            return new RemoteTeams(this.ctx, this.resolved, this.access, (id) => this.agentSessionControlFor(id));
        }
        /** Create or reconcile an owner-initiated transfer without exposing unrestricted history. */
        async handoff(sessionId, command) {
            const principal = principalOf(this.ctx.invocation);
            const authorize = (id) => {
                if (!this.access.sessionActionAllowed(id, principal, 'session/prompt') ||
                    !this.access.sessionActionAllowed(id, principal, 'session/events') ||
                    !this.access.sessionActionAllowed(id, principal, 'session/selectModel') ||
                    (principal !== undefined &&
                        this.ctx.get('remoteAccess')?.decide({
                            principal,
                            action: 'session/create',
                            resources: [{ kind: 'global' }],
                        }).kind !== 'allow'))
                    throw acpRemoteFailure('user-rejected', 'Session handoff requires permission to create and use both conversations.');
            };
            validateSessionId(sessionId);
            authorize(sessionId);
            if (!this.resolved.handoff)
                throw acpRemoteFailure('config', 'Session handoff is unavailable.');
            return this.resolved.handoff(sessionId, command, authorize, principal);
        }
        /** Apply a model only to the independent blank session selected by the user. */
        async selectBlankSessionModel(id, target) {
            validateSessionId(id);
            const principal = principalOf(this.ctx.invocation);
            const authorize = () => {
                if (!this.access.sessionActionAllowed(id, principal, 'session/selectModel'))
                    throw acpRemoteFailure('user-rejected', 'Selecting the destination model requires access to the session.');
            };
            authorize();
            if (!this.resolved.selectBlankSessionModel)
                throw acpRemoteFailure('config', 'Session model selection is unavailable.');
            await this.resolved.selectBlankSessionModel(id, target, authorize);
        }
        /** Restore the session after a provisional native cross-provider choice. */
        async restoreHandoffSource(id, source, target) {
            validateSessionId(id);
            const principal = principalOf(this.ctx.invocation);
            const authorize = () => {
                if (!this.access.sessionActionAllowed(id, principal, 'session/selectModel') ||
                    (principal !== undefined &&
                        this.ctx
                            .get('remoteAccess')
                            ?.decide({ principal, action: 'settings/mutate', resources: [{ kind: 'global' }] }).kind !== 'allow'))
                    throw acpRemoteFailure('user-rejected', 'Restoring this selection requires access to the model preference.');
            };
            authorize();
            if (!this.resolved.restoreHandoffSource)
                throw acpRemoteFailure('config', 'Session restoration is unavailable.');
            await this.resolved.restoreHandoffSource(id, source, target, authorize);
        }
        /** Report local storage totals only to a Host settings manager. */
        async storageUsage() {
            return this.storageForManager().status();
        }
        /** Schedule or cancel a single offline compaction; the caller cannot select paths or tables. */
        async scheduleStorageCompaction(enabled) {
            return this.storageForManager().schedule(enabled);
        }
        storageForManager() {
            if (!this.access.canManageSettings(principalOf(this.ctx.invocation)))
                throw acpRemoteFailure('user-rejected', 'Host settings access is required to manage storage');
            if (!this.storage)
                throw acpRemoteFailure('config', 'ACP storage maintenance is unavailable');
            return this.storage;
        }
        /** Global account metadata is visible only to a caller who can manage Host settings. */
        async accountUsage(agentId, refresh, peek, automatic) {
            const principal = principalOf(this.ctx.invocation);
            const requireSettingsAccess = () => {
                if (!this.access.canManageSettings(principal) ||
                    (principal !== undefined &&
                        this.ctx.get('remoteAccess')?.decide({
                            principal,
                            action: 'dshAcp/accountUsage',
                            resources: [{ kind: 'global' }],
                        }).kind !== 'allow'))
                    throw acpRemoteFailure('user-rejected', 'Host settings access is required to view account usage');
            };
            requireSettingsAccess();
            if (!ACP_AGENT_ID_PATTERN.test(agentId))
                throw badRequest('Invalid ACP Agent ID');
            // Peeks remain side-effect free even if a caller supplies another flag.
            const result = peek
                ? await this.accounts.read(agentId, false, true)
                : await this.accounts.read(agentId, !automatic && refresh === true, false, automatic === true, requireSettingsAccess);
            requireSettingsAccess();
            return result;
        }
        /** Resend one previously admitted message to its original ACP session. */
        async retryModelSwitchInput(sessionId, failureSeq, signal) {
            if (!Number.isSafeInteger(failureSeq) || failureSeq < 0)
                throw badRequest('Invalid unsent input');
            const principal = principalOf(this.ctx.invocation);
            const authorized = () => this.access.sessionActionAllowed(sessionId, principal, 'session/prompt');
            if (!authorized())
                throw acpRemoteFailure('user-rejected', 'Sending input is not authorized for this session');
            await this.access.requireOwnedSessionAccess(sessionId);
            if (this.resolved.retryModelSwitchInput === undefined)
                throw acpRemoteFailure('config', 'ACP input retry is unavailable');
            await this.resolved.retryModelSwitchInput(sessionId, failureSeq, principal, authorized, signal, () => this.access.sessionActionAllowed(sessionId, principal, 'session/selectModel') &&
                this.access.sessionActionAllowed(sessionId, principal, 'dshAcp/setAgentSessionOption'));
        }
        /** Identify this Host's fork journal owner without exposing paths or granting access. */
        nativeForkScope(sessionId) {
            if (!this.access.callerCanReadSession(sessionId))
                throw acpRemoteFailure('user-rejected', 'ACP fork source access is not authorized');
            try {
                if (this.resolved.nativeForkScope === undefined)
                    throw new Error('ACP native fork scope is unavailable');
                return this.resolved.nativeForkScope();
            }
            catch (error) {
                throw new RemoteError('dsh-acp/native-fork-scope-unavailable', 'ACP fork recovery storage is unavailable; no fork was started', { sessionId }, { cause: error });
            }
        }
        /** A proven refusal for a new reply-footer fork, scoped to this journal and caller. */
        async nativeForkUnsupported(sessionId, atSeq, scope) {
            if (!Number.isSafeInteger(atSeq) || atSeq < 0)
                throw badRequest('Invalid fork boundary');
            const principal = principalOf(this.ctx.invocation);
            const authorize = () => {
                if (!this.access.sessionActionAllowed(sessionId, principal, 'session/fork'))
                    throw acpRemoteFailure('user-rejected', 'Forking this session is not authorized');
                if (scope !== this.nativeForkScope(sessionId))
                    throw new RemoteError('dsh-acp/native-fork-scope-unavailable', 'The fork journal owner changed', { sessionId });
            };
            authorize();
            const unsupported = await this.resolved.nativeForkUnsupported?.(sessionId, atSeq).catch(() => false);
            authorize();
            return unsupported ?? false;
        }
        /** Preserve native ordinary-fork provenance without introducing a parent relationship. */
        async registerNativeFork(sessionId, sourceSessionId, atSeq) {
            if (!Number.isSafeInteger(atSeq) || atSeq < 0 || sessionId === sourceSessionId)
                throw badRequest('Invalid ACP native fork source or cut');
            if (!this.access.callerCanReadSession(sessionId) || !this.access.callerCanReadSession(sourceSessionId))
                throw acpRemoteFailure('user-rejected', 'ACP fork access is not authorized for both sessions');
            try {
                if (this.resolved.nativeFork === undefined)
                    throw new AcpNativeForkError('unavailable', 'ACP native fork registration is unavailable');
                await this.resolved.nativeFork(sessionId, sourceSessionId, atSeq);
            }
            catch (error) {
                if (error instanceof AcpNativeForkError)
                    throw new RemoteError('dsh-acp/native-fork-rejected', publicAcpErrorMessage(error.message), { sessionId, sourceSessionId, atSeq, reason: error.reason }, { cause: error });
                throw error;
            }
        }
        /** Read a bounded sidecar page. Raw payloads never cross the Remote boundary. */
        async auditTimeline(sessionId, request) {
            return this.journal.auditTimeline(sessionId, request);
        }
        /** Opening snapshot for the activity panel. Authorization is deliberately
         * separate from the sidecar query: a caller cannot turn an arbitrary string
         * into access to another DSH session's Agent trace. */
        async activitySnapshot(sessionId, request) {
            return this.journal.activitySnapshot(sessionId, request);
        }
        /** Fetch only the current rows belonging to a conversation window already loaded by DSH. */
        async activityCurrentPage(sessionId, request, signal) {
            return this.journal.activityCurrentPage(sessionId, request, signal);
        }
        /** Share one opening watermark and one gateway request across visible turns of the same owner. */
        async activityCurrentWindows(sessionId, request, signal) {
            return this.journal.activityCurrentWindows(sessionId, request, signal);
        }
        /** Exact immutable revision; use the same ownership gate as journal reads. */
        async activityDetail(sessionId, request, signal) {
            return this.journal.activityDetail(sessionId, request, signal);
        }
        /** Revision-cursor page used for reconnect/gap repair. The page contains
         * every committed revision, while the snapshot contains only current rows. */
        async activityPage(sessionId, request, signal) {
            return this.journal.activityPage(sessionId, request, signal);
        }
        /**
         * Snapshot-first live journal. The subscription is attached before the
         * opening read, so a revision committed during the opening window is either
         * present in the opening snapshot or remains queued for delivery. The
         * opening cursor is the unfiltered session head; clients filter activities
         * locally while retaining a contiguous reconnect cursor.
         */
        async *activityFollow(sessionId, request, signal) {
            yield* this.journal.activityFollow(sessionId, request, signal);
        }
        async teamMembers(lead) {
            return this.teams.teamMembers(lead);
        }
        async teamInteraction(lead) {
            return this.teams.teamInteraction(lead);
        }
        async setTeamInteraction(lead, interaction) {
            return this.teams.setTeamInteraction(lead, interaction);
        }
        /** Authoritative eligible descendants; no approval is recreated or answered here. */
        async approvalChildren(parent) {
            return this.teams.approvalChildren(parent);
        }
        async teamMemberModels(lead, sessionId) {
            return this.teams.teamMemberModels(lead, sessionId);
        }
        async setTeamMemberModel(lead, sessionId, model) {
            return this.teams.setTeamMemberModel(lead, sessionId, model);
        }
        async setTeamMemberMode(lead, sessionId, modeId) {
            return this.teams.setTeamMemberMode(lead, sessionId, modeId);
        }
        /** Live registrations for route admission and stored binding routes for historical session lookup. */
        async ownedProviderRoutes() {
            const history = await this.resolved.bindingFacts?.listBoundProviders?.();
            const generations = this.resolved.registry.registeredProviderGenerations?.();
            return {
                providers: [...(this.resolved.registry.registeredProviders?.() ?? [])].sort(),
                ...(generations === undefined ? {} : { generations }),
                ...(this.resolved.registry.switchableProviders
                    ? { switchableProviders: this.resolved.registry.switchableProviders() }
                    : {}),
                historicalProviders: [...new Set(history?.filter((id) => acpAgentIdFromRoute(id) !== undefined))].sort(),
            };
        }
        async projectedSubagentIds() {
            const sessionIds = this.resolved.projectedSubagentIds === null ? [] : await this.resolved.projectedSubagentIds();
            return { sessionIds: sessionIds.filter((id) => this.access.callerCanReadSession(id)) };
        }
        /**
         * 全部 provider 的健康行（executable/version/probe 快照收窄透传 + 五态
         * `state`）+ 沙箱/指标/活体会话连续性事实。`request.recheck === true` 时重探：
         * `agentId` 在场只检查并返回该 provider，缺席检查并返回全部。这样卡片操作
         * 不会为无关 Agent 运行 executable/version/protocol probe；缺省只读缓存视图
         * （面板打开不 spawn probe）。
         */
        async health(request) {
            return this.healthReader.health(this.access, principalOf(this.ctx.invocation), request);
        }
        /** Additive Agent-owned controls/context surface. It intentionally does not
         * reuse the legacy live Agent/options service, model picker, or DSH usage. */
        async agentSessionSnapshot(sessionId) {
            await this.access.requireOwnedSessionAccess(sessionId);
            const adapter = await this.agentSessionControlFor(sessionId);
            return await preserveAcpFailure(() => adapter.agentSessionSnapshot(sessionId));
        }
        /** Subscribe before reading: creation or a config notification cannot fall into the opening gap. */
        async *agentSessionFollow(target, signal) {
            const sessionId = typeof target === 'string' ? target : target.sessionId;
            const changes = this.resolved.agentSessionChanges;
            const facts = this.resolved.backendFacts;
            const resolver = this.resolved.agentSessionControl;
            if (changes === null || facts === null || resolver === null)
                throw acpRemoteFailure('config', 'ACP Agent session stream is unavailable');
            // Unlike the durable sidecar gate used by ACP-only controls, the stream
            // permits a live session before its first ACP binding so the client can
            // wait for the initial binding and receive a null baseline.
            if (sessionId.length === 0 ||
                sessionId.length > 256 ||
                !this.access.callerCanReadSession(sessionId) ||
                !(await changes.canRead(sessionId))) {
                throw acpRemoteFailure('user-rejected', 'ACP Agent session access is not authorized');
            }
            let dirty = true;
            let wake;
            const notify = () => {
                dirty = true;
                wake?.();
            };
            const unsubscribe = changes.subscribe(sessionId, notify);
            const unsubscribeDiscovery = typeof target === 'string' ? undefined : resolver(target.provider)?.subscribeDiscoveryChanges?.(notify);
            signal.addEventListener('abort', notify, { once: true });
            let previous;
            try {
                while (!signal.aborted) {
                    if (!dirty)
                        await new Promise((resolve) => {
                            wake = resolve;
                        });
                    wake = undefined;
                    if (signal.aborted)
                        break;
                    dirty = false;
                    const bound = await facts.readBindingProvider(sessionId);
                    // A pane can change its selected provider while the old binding still exists.
                    const matches = typeof target === 'string' || !bound || target.provider === bound;
                    const provider = matches ? bound : undefined;
                    const adapter = provider === undefined ? undefined : resolver(provider);
                    if (provider !== undefined && adapter === undefined)
                        throw acpRemoteFailure('config', 'The ACP Agent profile is unavailable');
                    const preview = typeof target !== 'string' && matches ? resolver(target.provider)?.firstTurnControls?.(sessionId) : undefined;
                    const snapshot = preview ??
                        (adapter === undefined ? null : await preserveAcpFailure(() => adapter.agentSessionSnapshot(sessionId)));
                    if (signal.aborted)
                        break;
                    const key = JSON.stringify(snapshot);
                    if (key === previous)
                        continue;
                    // A reconnected composer can release its pending send from this frame even
                    // if the write RPC never returned. It needs the same checkpoint as the writer.
                    if (snapshot?.preselection && snapshot.preselectionRevision) {
                        await this.flushFirstTurnSelection(sessionId);
                    }
                    if (signal.aborted)
                        break;
                    if (!this.access.callerCanReadSession(sessionId) || !(await changes.canRead(sessionId)))
                        throw acpRemoteFailure('user-rejected', 'ACP Agent session access is not authorized');
                    if (signal.aborted)
                        break;
                    // A disconnect, directory withdrawal or binding switch during the read supersedes this frame.
                    if (dirty && snapshot?.nativeCommands)
                        continue;
                    yield { type: previous === undefined ? 'opened' : 'changed', snapshot };
                    previous = key;
                }
            }
            finally {
                unsubscribe();
                unsubscribeDiscovery?.();
                signal.removeEventListener('abort', notify);
            }
        }
        async setAgentSessionOption(target, request, signal) {
            const sessionId = typeof target === 'string' ? target : target.sessionId;
            const principal = principalOf(this.ctx.invocation);
            const canSelectModel = () => this.access.sessionActionAllowed(sessionId, principal, 'session/selectModel') &&
                this.access.sessionActionAllowed(sessionId, principal, 'dshAcp/setAgentSessionOption');
            if (typeof target !== 'string') {
                return await this.writeFirstTurnSelection(target, request, signal);
            }
            await this.access.requireOwnedSessionAccess(sessionId);
            const adapter = await this.agentSessionControlFor(sessionId);
            return await preserveAcpFailure(() => adapter.setAgentSessionOption(sessionId, request, canSelectModel, signal));
        }
        async clearAgentPreselection(target, signal) {
            await this.writeFirstTurnSelection(target, null, signal);
        }
        writeFirstTurnSelection(target, choice, signal) {
            const principal = principalOf(this.ctx.invocation);
            const authorized = () => !signal?.aborted &&
                this.access.sessionActionAllowed(target.sessionId, principal, 'dshAcp/setAgentSessionOption') &&
                (choice !== null ||
                    this.access.sessionActionAllowed(target.sessionId, principal, 'dshAcp/clearAgentPreselection'));
            if (!authorized())
                throw acpRemoteFailure('user-rejected', 'The session setting cannot be changed');
            const adapter = this.resolved.agentSessionControl?.(target.provider);
            if (!adapter?.setFirstTurnOption)
                throw acpRemoteFailure('resume-conflict', 'Agent settings are unavailable');
            return preserveAcpFailure(async () => {
                const snapshot = adapter.setFirstTurnOption(target.sessionId, choice, authorized, target.preselectionRevision);
                await this.flushFirstTurnSelection(target.sessionId);
                if (!authorized())
                    throw acpRemoteFailure('user-rejected', 'The session setting cannot be changed');
                return snapshot;
            });
        }
        /** The native session append is visible before its background writer persists it. */
        async flushFirstTurnSelection(sessionId) {
            const sessions = this.ctx.get('sessions', false);
            const session = sessions?.get(SessionId(sessionId));
            if (!sessions || !session)
                throw acpRemoteFailure('resume-conflict', 'The session is unavailable.');
            try {
                if ((await sessions.flush(session)) && sessions.get(session.id) === session)
                    return;
            }
            catch (cause) {
                throw acpRemoteFailure('resume-conflict', 'The Agent setting could not be saved.', cause);
            }
            throw acpRemoteFailure('resume-conflict', 'The Agent setting could not be saved.');
        }
        async agentSessionControlFor(sessionId) {
            const provider = this.resolved.backendFacts === null ? undefined : await this.resolved.backendFacts.readBindingProvider(sessionId);
            if (provider === undefined)
                throw acpRemoteFailure('resume-conflict', 'No established ACP Agent session is available');
            const resolver = this.resolved.agentSessionControl;
            if (resolver === null)
                throw acpRemoteFailure('config', 'ACP Agent session controls are unavailable on this host');
            const adapter = resolver(provider);
            if (adapter === undefined)
                throw acpRemoteFailure('resume-conflict', 'No plugin-owned ACP Agent session is available');
            return adapter;
        }
        /** Read Host-owned recovery facts, including its durable store and in-memory fallback. */
        async recoverySnapshot(sessionId, includeWaitStage) {
            // First-use ACP sessions can be projected before session/new writes a
            // durable binding. Return an empty healthy view in that case without
            // reading potentially sensitive recovery records for an unowned ID.
            if (!(await this.access.hasOwnedSessionAccess(sessionId)))
                return healthyRecoveryView(sessionId);
            const persisted = this.resolved.recoveryStateStore === null ? undefined : await this.resolved.recoveryStateStore.read(sessionId);
            const view = persisted ?? healthyRecoveryView(sessionId);
            const waitStage = includeWaitStage === true ? this.resolved.recoveryStateStore?.waitStage?.(sessionId) : undefined;
            return waitStage ? { ...view, waitStage } : view;
        }
        /** Subscribe before reading volatile and durable recovery facts; reads stay side-effect-free. */
        async *recoveryFollow(sessionId, signal) {
            const changes = this.resolved.agentSessionChanges;
            if (changes === null ||
                typeof sessionId !== 'string' ||
                sessionId.length === 0 ||
                sessionId.length > 256 ||
                !(await changes.canRead(sessionId))) {
                throw acpRemoteFailure('user-rejected', 'ACP recovery access is not authorized for this DSH session');
            }
            let dirty = true;
            let wake;
            const notify = () => {
                dirty = true;
                wake?.();
            };
            const unsubscribe = changes.subscribe(sessionId, notify);
            signal.addEventListener('abort', notify, { once: true });
            let previous;
            try {
                while (!signal.aborted) {
                    if (!dirty)
                        await new Promise((resolve) => {
                            wake = resolve;
                        });
                    wake = undefined;
                    if (signal.aborted)
                        break;
                    dirty = false;
                    const snapshot = await this.recoverySnapshot(sessionId);
                    if (signal.aborted)
                        break;
                    const key = JSON.stringify(snapshot);
                    if (key === previous)
                        continue;
                    yield { type: previous === undefined ? 'opened' : 'changed', snapshot };
                    previous = key;
                }
            }
            finally {
                unsubscribe();
                signal.removeEventListener('abort', notify);
            }
        }
        async recoveryAdapterFor(sessionId) {
            const provider = this.resolved.backendFacts === null ? undefined : await this.resolved.backendFacts.readBindingProvider(sessionId);
            if (provider === undefined)
                throw acpRemoteFailure('resume-conflict', `ACP recovery binding is unavailable for session "${sessionId}"`);
            const adapter = this.resolved.recoveryAdapter?.(provider);
            if (adapter === undefined)
                throw acpRemoteFailure('config', `ACP recovery profile is unavailable for provider "${provider}"`);
            return adapter;
        }
        /** Serialize destructive recovery choices for one owned session only. */
        async runRecoveryOperation(sessionId, operation) {
            await this.access.requireOwnedSessionAccess(sessionId);
            if (this.recoveryOperations.has(sessionId))
                throw acpRemoteFailure('resume-conflict', 'An ACP recovery action is already in progress for this session');
            this.recoveryOperations.add(sessionId);
            try {
                const adapter = await this.recoveryAdapterFor(sessionId);
                await preserveAcpFailure(() => operation(adapter));
                return await this.recoverySnapshot(sessionId);
            }
            finally {
                this.recoveryOperations.delete(sessionId);
            }
        }
        /** Retry the original durable Agent binding; never resends the interrupted prompt. */
        async retryOriginal(sessionId) {
            return await this.runRecoveryOperation(sessionId, (adapter) => adapter.retryOriginal(sessionId));
        }
        /** Rebind a blank ACP context and return recovery state without requiring an option snapshot. */
        async rebindRecoveryBlank(sessionId) {
            return await this.runRecoveryOperation(sessionId, (adapter) => adapter.rebindBlank(sessionId));
        }
        /**
         * Read the current backend from its durable binding, then request header.
         * A known live session without either fact is blank; an absent or unreadable
         * session without live existence evidence is rejected rather than guessed.
         */
        async backendOf(sessionId) {
            // This query intentionally includes native/blank sessions so the model
            // picker can decide whether an ACP switch must create a new DSH session.
            const facts = this.resolved.backendFacts;
            if (facts === null) {
                throw acpRemoteError(new AcpClientError('protocol-error', `dsh-acp: backend facts are not wired on this host; cannot determine the backend of session "${sessionId}"`, { category: 'config' }));
            }
            const bound = await facts.readBindingProvider(sessionId);
            if (bound !== undefined)
                return { state: 'established', provider: bound, acpBinding: true };
            try {
                const header = await facts.peekHeaderProvider(sessionId);
                return header === undefined ? { state: 'blank' } : { state: 'established', provider: header };
            }
            catch (error) {
                // 无日志可读时活体（任意 backend，含尚未落 header 的新 native 会话）仍是
                // 存在性证据：无 header 即 blank。
                if (facts.hasLiveAgent(sessionId))
                    return { state: 'blank' };
                throw acpRemoteError(new AcpClientError('protocol-error', `dsh-acp: cannot determine the execution backend of session "${sessionId}": the session does not exist or its log is unreadable`, { category: 'config', cause: error }));
            }
        }
        /** Only show independent destinations the caller can read from this source. */
        async createdAgentSessions(source) {
            validateSessionId(source);
            if (!this.access.callerCanReadSession(source))
                return [];
            return (this.createdSessions?.(source) ?? []).filter((row) => this.access.callerCanReadSession(row.sessionId));
        }
        /**
         * boundSessions（删除确认提示）：该 profile（按 agent id）当前被多少个
         * 既有 DSH 会话的 sidecar binding 引用——删除 profile 后这些会话显示
         * backend-unavailable，面板在确认文案中如实预告。纯读零副作用；agent id
         * 非法或未接线一律 throw（不冒充 0）。
         */
        async boundSessions(agentId) {
            if (!ACP_AGENT_ID_PATTERN.test(agentId)) {
                throw acpRemoteError(new AcpClientError('protocol-error', `dsh-acp: invalid agent id ${JSON.stringify(agentId)} (must match ${String(ACP_AGENT_ID_PATTERN)})`, { category: 'config' }));
            }
            const facts = this.resolved.bindingFacts;
            if (facts === null) {
                throw acpRemoteError(new AcpClientError('protocol-error', `dsh-acp: binding facts are not wired on this host; cannot count sessions bound to "${agentId}"`, { category: 'config' }));
            }
            return { agentId, count: await facts.countBoundSessions(acpRouteId(agentId)) };
        }
        /** Recent independent review facts from this session's ledger, projected before crossing the Remote boundary. */
        async recentApprovalReviews(sessionId, beforeSeq) {
            const access = this.access;
            const principal = principalOf(this.ctx.invocation);
            const authorize = async () => {
                await access.requireOwnedSessionAccess(sessionId);
                if (!access.sessionActionAllowed(sessionId, principal, 'dshAcp/recentApprovalReviews'))
                    throw acpRemoteFailure('user-rejected', 'ACP approval history access is not authorized for this session');
            };
            await authorize();
            if (!this.recentReviews)
                throw acpRemoteFailure('config', 'ACP approval history is unavailable on this host');
            if (beforeSeq !== undefined && (!Number.isSafeInteger(beforeSeq) || beforeSeq < 1))
                throw badRequest('ACP approval history cursor must be a positive safe integer');
            let page;
            try {
                page = await this.recentReviews(sessionId, beforeSeq);
            }
            catch (cause) {
                throw acpRemoteFailure('config', 'ACP approval history could not be read', cause);
            }
            await authorize();
            return { sessionId, ...page };
        }
    };
})();
export { AcpRemoteService };
function healthyRecoveryView(sessionId) {
    return {
        dshSessionId: sessionId,
        kind: 'healthy',
        cause: null,
        detail: null,
        provider: null,
        acpSessionId: null,
        generation: null,
        interruptedTurnId: null,
        lastAttemptAt: null,
        lastUserAction: null,
        updatedAt: 0,
    };
}
//# sourceMappingURL=service.js.map