import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-workspace'

// DSH 0.4 owns directories on environments. Re-read on every snapshot so a
// changed default invalidates previously selected history and worktree paths.
export function workspaceDirectories(registry: Context['workspaceRegistry']) {
  return registry.list().map(({ id, title, sessionIds, defaultEnvironmentId }) => ({
    id,
    title,
    sessionIds,
    path: registry.environments.mainDirectory(defaultEnvironmentId),
  }))
}
