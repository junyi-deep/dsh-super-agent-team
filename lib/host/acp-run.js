var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
// This process runs with the profile's actual environment, including changes
// made since the last scan. Resolve again and fail closed before importing ACP.
import { fileURLToPath } from 'node:url';
import { bridges, findCli } from './local-agents.js';
const command = process.argv[2] ?? '';
const bridge = bridges.get(command);
if (!bridge)
    throw new Error('Unknown ACP bridge');
const cli = await findCli(bridge, process.env);
if (!cli)
    throw new Error('Local CLI not found: ' + bridge.cli);
process.env[bridge.variable] = cli;
const entry = command === 'pi-acp'
    ? import.meta.resolve('pi-acp')
    : new URL('../bridges/' + command + '.js', import.meta.url).href;
process.argv.splice(1, 2, fileURLToPath(entry));
await import(__rewriteRelativeImportExtension(entry));
//# sourceMappingURL=acp-run.js.map