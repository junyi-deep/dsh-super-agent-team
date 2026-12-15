export declare const bridges: Map<string, {
    cli: string;
    variable: string;
}>;
type Environment = Readonly<Record<string, string | undefined>>;
export declare function windowsPath(host: Environment): string;
export declare function cliCandidates(cli: string, command: string, path: string, windows?: boolean): string[];
export declare function findCli({ cli, variable, executable }: {
    cli: string;
    variable?: string;
    executable?: string;
}, env: Environment, host?: Environment): Promise<string | undefined>;
export declare function scanAgents(agents: Record<string, {
    command: string;
    env: Environment;
}>): Promise<{
    id: string;
    cli: string;
    found: boolean;
    path: string | undefined;
}[]>;
export {};
