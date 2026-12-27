// src/host/acp-run.ts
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
function value(env, name, windows = process.platform === "win32") {
  if (!windows) return env[name];
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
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
function cliCandidates(cli2, command2, path, windows = process.platform === "win32") {
  const { delimiter, dirname, join } = windows ? win32 : posix;
  const isAbsolute2 = windows ? absoluteWindows : posix.isAbsolute;
  if (!isAbsolute2(command2) && /[\/\\]/.test(command2)) return [];
  const paths = isAbsolute2(command2) ? [command2] : path.split(delimiter).map((s) => s.replace(/^"(.*)"$/, "$1")).filter(isAbsolute2).map((dir) => join(dir, command2));
  if (!windows) return paths;
  return paths.flatMap((file) => {
    if (cli2 === "claude") {
      const native = /\.exe$/i.test(file) ? file : file + ".exe";
      if (command2 !== cli2) return [native];
      return [
        native,
        join(dirname(file), "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")
      ];
    }
    if (/\.(exe|cmd|bat|com)$/i.test(file)) return [file];
    return (cli2 === "opencode" ? [".exe", ".cmd"] : [".exe", ".cmd", ".bat", ".com"]).map((ext) => file + ext);
  });
}
async function findCli({ cli: cli2, variable, executable }, env, host = process.env) {
  const command2 = variable && (value(env, variable) ?? value(host, variable));
  const path = value(env, "PATH") ?? (process.platform === "win32" ? windowsPath(host) : host.PATH ?? "");
  const files = cliCandidates(cli2, executable || command2 || cli2, path);
  if (cli2 === "pi" && !command2 && !executable && value(env, "PATH") === void 0 && process.platform !== "win32" && host.HOME && posix.isAbsolute(host.HOME)) {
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

// src/host/acp-run.ts
var command = process.argv[2] ?? "";
var bridge = bridges.get(command);
if (!bridge) throw new Error("Unknown ACP bridge");
var explicit = process.env.DSH_BRIDGE_EXPLICIT_PATH === "1";
delete process.env.DSH_BRIDGE_EXPLICIT_PATH;
var cli = await findCli(bridge, explicit ? process.env : {});
if (!cli) throw new Error("Local CLI not found: " + bridge.cli);
process.env[bridge.variable] = cli;
var entry = command === "pi-acp" ? import.meta.resolve("pi-acp") : new URL("../bridges/" + command + ".js", import.meta.url).href;
process.argv.splice(1, 2, fileURLToPath(entry));
await import(entry);
