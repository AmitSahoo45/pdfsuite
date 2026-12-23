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
    | { type: 'error'; message: string };
