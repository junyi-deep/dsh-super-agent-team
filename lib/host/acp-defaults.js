import { fileURLToPath } from 'node:url';
import { bridges, windowsPath } from './local-agents.js';
// Persist ordinary editable data. DSH's unset operation restores inherited
// defaults, so seed the user layer once and respect even an explicit empty map.
export function seedAgents(current) {
    if (Object.hasOwn(current, 'agents'))
        return current;
    return {
        ...current,
        agents: {
            claude: { name: 'Claude Code', command: 'claude-agent-acp', runtime: 'claude' },
            codex: { name: 'Codex', command: 'codex-acp', runtime: 'codex' },
            opencode: { name: 'OpenCode', command: 'opencode', args: ['acp'] },
            pi: { name: 'Pi', command: 'pi-acp' },
        },
    };
}
// Resolve from this package on every host start. Never store a user-specific
// path in DSH or rely on a global npm bin directory. Custom paths pass through.
export function launchAgent(agent) {
    if (!bridges.has(agent.command) && agent.command !== 'opencode')
        return agent;
    if (process.platform === 'win32' && !Object.keys(agent.env).some((key) => key.toUpperCase() === 'PATH')) {
        agent = { ...agent, env: { ...agent.env, PATH: windowsPath(process.env) } };
    }
    if (agent.command === 'opencode')
        return agent;
    const entry = fileURLToPath(new URL('./acp-run.js', import.meta.url));
    return {
        ...agent,
        command: process.execPath,
        args: [entry, agent.command, ...agent.args],
        env: process.versions.electron ? { ...agent.env, ELECTRON_RUN_AS_NODE: '1' } : agent.env,
    };
}
//# sourceMappingURL=acp-defaults.js.map