export type Activity = {
    dshSessionId: string;
    ownerDshSessionId: string;
    kind: string;
    status: string;
    activityId: string;
    revisionSeq: number;
    presentation: string;
    time: number;
    rawDetail?: string;
};
export type Delegation = {
    nativeId: string;
    label: string;
    task: string;
    result: string;
    start: number;
    end: number;
};
export declare function collect(provider: string, sid: string, binding: string, rows: Activity[]): Delegation[];
export declare function cleanReport(value: string): string;
