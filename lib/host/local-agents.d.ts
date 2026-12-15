export declare const bridges: Map<string, {
    cli: string;
    variable: string;
}>;
type Environment = Readonly<Record<string, string | undefined>>;
export declare function cliCandidates(cli: string, command: string, path: string, windows?: boolean): string[];
export declare function findCli({ cli, variable }: {
    cli: string;
    variable: string;
}, env: Environment, host?: Environment): Promise<string | undefined>;
export declare function scanAgents(agents: Record<string, {
    command: string;
    env: Environment;
}>): Promise<{
    id: string;
    cli: string;
    found: boolean;
}[]>;
export {};
