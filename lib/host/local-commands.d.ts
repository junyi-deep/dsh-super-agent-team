import type { LocalCommand } from '../shared/remote.ts';
/** Best-effort local previews. A preview never grants permission to invoke a command. */
export declare function localCommands(provider: string, cwd: string, home?: string): Promise<LocalCommand[]>;
