export declare function probeQueue<T>(items: T[], run: (item: T) => Promise<void>, active?: () => boolean): Promise<void>;
