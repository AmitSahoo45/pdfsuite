import type { JobId, OperationFile, OperationProgress, OperationResult } from './operation';

export interface RunRequest {
    id: JobId;
    files: OperationFile[];
    options: unknown;
}

export type RunReply =
    | { type: 'progress'; progress: OperationProgress }
    | { type: 'done'; result: OperationResult }
    | { type: 'error'; message: string };
