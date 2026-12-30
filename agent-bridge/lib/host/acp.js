// src/shared/probes.ts
async function probeQueue(items, run, active = () => true) {
  const queue = items.values();
  async function worker() {
    while (active()) {
      const item = queue.next();
      if (item.done) return;
      await run(item.value);
    }
  }
  await Promise.all([worker(), worker()]);
}

// src/host/bridge-migration.ts
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// src/host/acp-defaults.ts
import { fileURLToPath } from "node:url";

// src/host/local-agents.ts
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { basename, isAbsolute, posix, win32 } from "node:path";
var bridges = /* @__PURE__ */ new Map([
  ["claude-agent-acp", { cli: "claude", variable: "CLAUDE_CODE_EXECUTABLE" }],
  ["codex-acp", { cli: "codex", variable: "CODEX_PATH" }],
  ["pi-acp", { cli: "pi", variable: "PI_ACP_PI_COMMAND" }]
]);
function value(env, name2, windows = process.platform === "win32") {
  if (!windows) return env[name2];
  const key = Object.keys(env).find((k) => k.toUpperCase() === name2);
  return key ? env[key] : void 0;
}
function absoluteWindows(path) {
  return /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path);
}
function windowsPath(host) {
  const get = (key) => value(host, key, true);
  const paths = (get("PATH") ?? "").split(";").map((s) => s.replace(/^"(.*)"$/, "$1"));
  function add(key, ...parts) {
    const root = get(key);
    if (root && absoluteWindows(root)) paths.push(win32.join(root, ...parts));
  }
  add("USERPROFILE", ".local", "bin");
  add("APPDATA", "npm");
  add("NPM_CONFIG_PREFIX");
  add("PNPM_HOME");
  add("LOCALAPPDATA", "pnpm");
  add("SCOOP", "shims");
  add("USERPROFILE", "scoop", "shims");
  add("LOCALAPPDATA", "Microsoft", "WinGet", "Links");
  add("LOCALAPPDATA", "Microsoft", "WindowsApps");
  add("USERPROFILE", ".bun", "bin");
  add("USERPROFILE", ".opencode", "bin");
  add("VOLTA_HOME", "bin");
  add("LOCALAPPDATA", "Volta", "bin");
  add("PROGRAMFILES", "nodejs");
  return [...new Set(paths.filter(absoluteWindows))].join(";");
}
function cliCandidates(cli, command, path, windows = process.platform === "win32") {
  const { delimiter, dirname, join: join2 } = windows ? win32 : posix;
  const isAbsolute2 = windows ? absoluteWindows : posix.isAbsolute;
  if (!isAbsolute2(command) && /[\/\\]/.test(command)) return [];
  const paths = isAbsolute2(command) ? [command] : path.split(delimiter).map((s) => s.replace(/^"(.*)"$/, "$1")).filter(isAbsolute2).map((dir) => join2(dir, command));
  if (!windows) return paths;
  return paths.flatMap((file) => {
    if (cli === "claude") {
      const native = /\.exe$/i.test(file) ? file : file + ".exe";
      if (command !== cli) return [native];
      return [
        native,
        join2(dirname(file), "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")
      ];
    }
    if (/\.(exe|cmd|bat|com)$/i.test(file)) return [file];
    return (cli === "opencode" ? [".exe", ".cmd"] : [".exe", ".cmd", ".bat", ".com"]).map((ext) => file + ext);
  });
}
async function findCli({ cli, variable, executable }, env, host = process.env) {
  const command = variable && (value(env, variable) ?? value(host, variable));
  const path = value(env, "PATH") ?? (process.platform === "win32" ? windowsPath(host) : host.PATH ?? "");
  const files = cliCandidates(cli, executable || command || cli, path);
  if (cli === "pi" && !command && !executable && value(env, "PATH") === void 0 && process.platform !== "win32" && host.HOME && posix.isAbsolute(host.HOME)) {
    files.push(posix.join(host.HOME, ".local/share/dsh-super-agent-team/tools/node_modules/.bin/pi"));
  }
  for (const file of files) {
    try {
      if (!(await stat(file)).isFile()) continue;
      await access(file, constants.X_OK);
      return file;
    } catch {
    }
  }
}
async function scanAgents(agents) {
  const checks = Object.entries(agents).flatMap(([id, agent]) => {
    const native = agent.command === "opencode" || isAbsolute(agent.command) && /^opencode(?:\.exe|\.cmd)?$/i.test(basename(agent.command));
    const bridge = native ? { cli: "opencode", executable: agent.command } : bridges.get(agent.command);
    return bridge ? [findCli(bridge, agent.env).then((path) => ({ id, cli: bridge.cli, found: !!path, path }))] : [];
  });
  return Promise.all(checks);
}
function profileEngine(id, profile) {
  const runtime = profile.runtime ?? id;
  if (runtime === "claude" || runtime === "codex") return runtime;
  if (profile.runtime) return "external";
  const cmd = win32.basename(profile.command).replace(/\.(?:exe|cmd|bat)$/i, "");
  switch (cmd) {
    case "claude-agent-acp":
      return "claude";
    case "codex-acp":
      return "codex";
    case "pi-acp":
      return "pi";
    case "opencode":
      return "opencode";
    default:
      return "external";
  }
}

// src/host/acp-defaults.ts
function seedAgents(current) {
  if (Object.hasOwn(current, "agents")) return current;
  return { ...current, agents: defaultAgents() };
}
function defaultAgents() {
  return {
    claude: { name: "Claude Code", command: "claude-agent-acp", runtime: "claude" },
    codex: { name: "Codex", command: "codex-acp", runtime: "codex" },
    opencode: { name: "OpenCode", command: "opencode", args: ["acp"] },
    pi: { name: "Pi", command: "pi-acp" }
  };
}
function launchAgent(agent) {
  if (!bridges.has(agent.command) && agent.command !== "opencode") return agent;
  if (process.platform === "win32" && !Object.keys(agent.env).some((key) => key.toUpperCase() === "PATH")) {
    agent = { ...agent, env: { ...agent.env, PATH: windowsPath(process.env) } };
  }
  if (agent.command === "opencode") return agent;
  const entry = fileURLToPath(new URL("./acp-run.js", import.meta.url));
  return {
    ...agent,
    command: process.execPath,
    args: [entry, agent.command, ...agent.args],
    env: {
      ...agent.env,
      ...process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {},
      ...agent.command === "pi-acp" && Object.hasOwn(agent.env, "PATH") ? { DSH_BRIDGE_EXPLICIT_PATH: "1" } : {}
    }
  };
}
function commandScope(id, profile, inherited = process.env) {
  const kernel = profileEngine(id, profile);
  if (kernel === "external" || Object.keys(profile.env).length) return;
  const command = { claude: "claude-agent-acp", codex: "codex-acp", pi: "pi-acp", opencode: "opencode" }[kernel];
  if (profile.command !== command || (kernel === "opencode" ? profile.args.length !== 1 || profile.args[0] !== "acp" : profile.args.length !== 0))
    return;
  const redirects = {
    claude: ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_EXECUTABLE", "CLAUDE_CODE_PATH"],
    codex: ["CODEX_HOME", "CODEX_PATH", "CODEX_BIN"],
    opencode: ["OPENCODE_CONFIG", "OPENCODE_CONFIG_DIR", "OPENCODE_CONFIG_CONTENT", "XDG_CONFIG_HOME"],
    pi: ["PI_CODING_AGENT_DIR", "PI_CODING_AGENT_CONFIG_DIR", "PI_ACP_PI_COMMAND"]
  }[kernel];
  if (Object.keys(inherited).some((k) => redirects.includes(k.toUpperCase()))) return;
  if (id !== kernel && kernel !== "claude" && kernel !== "codex") return;
  return { kernel, projectOnly: id !== kernel };
}

// src/host/bridge-migration.ts
import { isMap, isSeq, parseDocument } from "yaml";
var legacy = "dsh-super-agent-team/acp";
function unusedDefaults(db) {
  const profiles = db.prepare("SELECT profile_id, present, incarnation FROM profile_instances ORDER BY profile_id LIMIT 5").all();
  const defaults = Object.keys(defaultAgents()).sort();
  if (profiles.length !== defaults.length || profiles.some((row, i) => row.present !== 1 || row.incarnation !== null || row.profile_id !== defaults[i]))
    return false;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => String(r.name));
  if (!["bindings", "dispatch_ledger", "recovery_states", "native_fork_scope"].every((t) => tables.includes(t)))
    return false;
  const scopes = db.prepare("SELECT singleton, scope_id FROM native_fork_scope LIMIT 2").all();
  if (scopes.length !== 1 || scopes[0]?.singleton !== 1 || !scopes[0].scope_id) return false;
  for (const table of tables) {
    if (table === "profile_instances" || table === "native_fork_scope") continue;
    if (!/^[a-z_]+$/.test(table) || db.prepare(`SELECT 1 FROM "${table}" LIMIT 1`).get()) return false;
  }
  return true;
}
function checkBridgeMigration(profile, root, configured) {
  for (const path2 of [profile?.patchPath, profile?.home && join(profile.home, "cordis.patch.yml")]) {
    if (!path2 || !existsSync(path2)) continue;
    const doc = parseDocument(readFileSync(path2, "utf8"), { logLevel: "silent" });
    if (doc.errors.length) throw Error("\u65E0\u6CD5\u6838\u5BF9 Agent Bridge \u914D\u7F6E\uFF0C\u8BF7\u68C0\u67E5 DSH \u914D\u7F6E\u6587\u4EF6\u3002");
    if (isSeq(doc.contents) && doc.contents.items.some(
      (row) => isMap(row) && String(row.get("id")) === "sat-acp" && String(row.get("name")) === legacy
    ))
      throw Error("\u8BF7\u5C06 sat-acp \u65E7\u914D\u7F6E\u7684\u6A21\u5757\u540D\u8FC1\u79FB\u81F3 dsh-agent-bridge/acp\uFF0C\u4FDD\u7559\u539F\u6709 agents \u540E\u91CD\u542F\u3002");
  }
  if (configured || !root) return;
  const path = join(root, "sidecar.sqlite");
  if (!existsSync(path)) return;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("BEGIN");
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'profile_instances'").get();
    if (!has || !db.prepare("SELECT 1 FROM profile_instances WHERE present=1 LIMIT 1").get()) return;
    if (unusedDefaults(db)) return "unused-defaults";
    throw Error("\u53D1\u73B0\u65E7\u7248\u5916\u90E8\u4F1A\u8BDD\u914D\u7F6E\uFF0C\u8BF7\u5148\u6062\u590D sat-acp \u7684 agents\uFF0C\u907F\u514D\u4E22\u5931\u5DF2\u6709\u7ED1\u5B9A\u3002");
  } finally {
    db.close();
  }
}

// src/host/acp.ts
import { Context } from "@deepseek-ai/cordis";
import * as adapter from "#sat-acp";
import { TYPERT } from "#sat-acp-typert";
import { Config } from "#sat-acp";
var name = "sat-acp";
var inject2 = [...adapter.inject, "typert"];
async function apply2(ctx, config) {
  const entry = ctx.fiber.entry;
  const configured = Object.hasOwn(entry?.options.config ?? {}, "agents");
  const profile = ctx.get("profileContext", false);
  const home = ctx.get("dshHomePath", false);
  if (ctx.get("dshAcp", false)) throw Error("\u68C0\u6D4B\u5230\u8FD0\u884C\u4E2D\u7684 ACP \u9002\u914D\u5668\uFF0C\u5DF2\u505C\u6B62\u91CD\u590D\u6CE8\u518C\u3002");
  let bootstrap = checkBridgeMigration(profile, home?.("dsh-acp"), configured) === "unused-defaults";
  const initial = config.agents.get();
  if (configured) {
    const raw = entry?.options.config?.agents;
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== Object.keys(initial).length || Object.keys(raw).some((id) => !Object.hasOwn(initial, id)))
      throw Error("Agent Bridge \u672A\u80FD\u5B8C\u6574\u8BFB\u53D6\u5DF2\u6709\u914D\u7F6E\uFF0C\u8BF7\u6838\u5BF9 sat-acp \u7684 agents\u3002");
  }
  ctx.provide("satLocalAgents", {
    scan: () => scanAgents(config.agents.get()),
    commandScope: (id) => {
      const profiles = config.agents.get();
      return Object.hasOwn(profiles, id) ? commandScope(id, profiles[id]) : void 0;
    },
    kind: (id) => {
      const profiles = config.agents.get();
      return Object.hasOwn(profiles, id) ? profileEngine(id, profiles[id]) : void 0;
    }
  });
  ctx.effect(() => ctx.typert.register(TYPERT));
  await adapter.apply(ctx, {
    ...config,
    agents: {
      get: () => {
        const agents = config.agents.get();
        if (Object.hasOwn(entry?.options.config ?? {}, "agents") || Object.keys(agents).length)
          bootstrap = false;
        if (bootstrap)
          return Object.fromEntries(
            Object.entries(defaultAgents()).map(([id, agent]) => [
              id,
              launchAgent({ args: [], env: {}, ...agent })
            ])
          );
        return Object.fromEntries(Object.entries(agents).map(([id, agent]) => [id, launchAgent(agent)]));
      }
    }
  });
  let active = true;
  ctx.effect(() => () => {
    active = false;
  });
  async function warmup() {
    if (!active) return;
    const local = await scanAgents(config.agents.get());
    await probeQueue(
      local.filter((row) => row.found),
      async ({ id }) => {
        const provider = "acp-" + id;
        if (!ctx.llm.listProviders().some((item) => item.id === provider)) return;
        await ctx.llm.listModels(provider).catch(() => void 0);
      },
      () => active
    );
  }
  const ready = ctx[Context.root].loader.await();
  if (entry && !configured) {
    ctx.inject(["configEditor"], (scope) => {
      let editing = true;
      scope.effect(() => () => {
        editing = false;
      });
      void ready.then(async () => {
        if (!editing) return;
        await scope.configEditor.edit(entry, seedAgents);
        await warmup();
      }).catch(() => {
        if (editing) scope.logger.warn("\u65E0\u6CD5\u521D\u59CB\u5316\u5916\u90E8\u5185\u6838\u3002\u8BF7\u68C0\u67E5 DSH \u914D\u7F6E\u662F\u5426\u53EF\u5199\u3002");
      });
    });
  } else {
    void ready.then(warmup).catch(() => {
      if (active) ctx.logger.warn("\u5916\u90E8\u5185\u6838\u81EA\u52A8\u68C0\u67E5\u5931\u8D25\uFF0C\u53EF\u5728\u8BBE\u7F6E\u4E2D\u91CD\u65B0\u626B\u63CF\u3002");
    });
  }
}
export {
  Config,
  apply2 as apply,
  inject2 as inject,
  name
};
