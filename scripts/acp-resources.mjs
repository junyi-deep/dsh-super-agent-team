// Use metadata on a standard notification. Do not serialize SDK objects:
// they may include commands, endpoint URLs, environment variables or auth.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export function claudeResources(message) {
  if (message.subtype === 'hook_started')
    return typeof message.hook_event === 'string' ? { hookEvent: message.hook_event } : {}
  const names = (arr) =>
    Array.isArray(arr) ? arr.filter((x) => typeof x === 'string').slice(0, 512) : undefined
  return {
    skills: names(message.skills),
    agents: names(message.agents),
    mcp: Array.isArray(message.mcp_servers)
      ? message.mcp_servers.slice(0, 256).map(({ name, status }) => ({ name, status }))
      : undefined,
  }
}

export function codexResources(kind, result) {
  if (kind === 'servers')
    return {
      mcp: result
        .slice(0, 256)
        .map(({ name, runtimeStatus }) => ({ name, status: runtimeStatus ?? 'unknown' })),
    }
  if (kind === 'hooks') {
    const hooks = result?.data?.[0]?.hooks
    return Array.isArray(hooks)
      ? {
          hooks: hooks
            .slice(0, 512)
            .map((item) => item.eventName ?? item.event)
            .filter((s) => typeof s === 'string'),
        }
      : {}
  }
  // Agents may also have scalar settings (max_depth etc.). Only object
  // keys describe configured roles. The config itself stays in app-server.
  const roles = result?.config?.agents
  return roles && typeof roles === 'object'
    ? {
        agents: Object.keys(roles)
          .filter((key) => roles[key] && typeof roles[key] === 'object' && !Array.isArray(roles[key]))
          .slice(0, 512),
      }
    : {}
}

function patch(src, needle, replacement) {
  assert.equal(src.split(needle).length, 2, 'Native resource boundary changed: ' + needle)
  return src.replace(needle, () => replacement)
}

export async function installBridgeResources(dest) {
  const claude = join(dest, 'claude-agent-acp.js')
  let src = await readFile(claude, 'utf8')
  const event = `void this.client.sessionUpdate({
    sessionId: params.sessionId,
    update: { sessionUpdate: "session_info_update", _meta: {"dsh/resources": (${claudeResources.toString()})(message)} }
  }).catch(() => {});`
  const init = 'case "init":\n                if (message.permissionMode)'
  src = patch(src, init, 'case "init":\n' + event + '\nif (message.permissionMode)')
  const hook = 'case "hook_started":\n              case "hook_progress":'
  src = patch(src, hook, 'case "hook_started":\n' + event + '\nbreak;\ncase "hook_progress":')
  await writeFile(claude, src)

  const codex = join(dest, 'codex-acp.js')
  src = await readFile(codex, 'utf8')
  const published = 'sessionUpdate: "available_commands_update",\n        availableCommands\n      });'
  src = patch(
    src,
    published,
    published +
      `
    // Optional RPCs run independently and cannot delay command discovery or
    // block a prompt on older versions of the native app-server.
    const report = async (kind, query) => {
      try {
        const data = (${codexResources.toString()})(kind, await query());
        if (shouldPublish() && this.publishRevisions.get(sessionState) === revision && Object.keys(data).length)
          await session.update({sessionUpdate:"session_info_update", _meta:{"dsh/resources":data}});
      } catch {}
    };
    const api = this.codexAcpClient.appServerClient;
    void report("servers", () => listMcpServerStatus(this.codexAcpClient, sessionState.sessionId));
    void report("hooks", () => api.hooksList({cwds:[sessionState.cwd]}));
    void report("agents", () => api.configRead({includeLayers:false,cwd:sessionState.cwd}));`,
  )
  await writeFile(codex, src)
}

// Observe only after the profile adapter has checked both the live runtime
// identity and native session id, including during connection replacement.
export async function installResourceCapture(dest) {
  const profile = join(dest, 'lib/host/composition/profile-adapter.js')
  const src = await readFile(profile, 'utf8')
  const marker = 'recordCodeBuddyReview?.(runtime.agentInfo?.name, notification);'
  await writeFile(
    profile,
    patch(
      src,
      marker,
      `${marker}
  if (notification.update?._meta?.['dsh/resources'] || notification.update?.sessionUpdate === 'available_commands_update') {
    const ref = new WeakRef(runtime), native = notification.sessionId, profileRef = new WeakRef(this);
    this.hostRoot?.get?.('agentBridgeResources', false)?.observe(sessionId, 'acp-' + this.profileId, runtime,
      () => profileRef.deref()?.runtimeForSession(sessionId) === ref.deref() && ref.deref()?.acpSessionId === native, notification.update);
  }`,
    ),
  )
}
