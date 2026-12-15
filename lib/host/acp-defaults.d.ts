export declare function seedAgents(current: Record<string, unknown>): Record<string, unknown>;
export declare function launchAgent<T extends {
    command: string;
    args: readonly string[];
    env: Readonly<Record<string, string>>;
}>(agent: T): T;
