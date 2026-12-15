export declare function commandName(value: string): string | undefined;
export declare function commandToken(provider: string, name: string): string;
export declare function parseToken(value: string): {
    provider: string;
    name: string;
} | undefined;
export declare function nativeSpelling(provider: string, name: string): string;
export declare function unwrapCommand(provider: string, text: string): string | false | undefined;
