import type { JobId, OperationFile, OperationProgress, OperationResult } from './operation';

export interface RunRequest {
    id: JobId;
    files: OperationFile[];
    options: unknown;
}

/** Asks a worker to load the code of a job that may follow. */
export interface WarmRequest {
    warm: JobId;
}

export type RunReply =
    | { type: 'progress'; progress: OperationProgress }
    | { type: 'done'; result: OperationResult }
    /** `offline`: something could not be fetched, so the file is not to blame. */
    | { type: 'error'; message: string; offline: boolean };
