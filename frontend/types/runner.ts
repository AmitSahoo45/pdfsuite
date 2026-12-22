import type { OperationFile, OperationId, OperationProgress, OperationResult } from './operation';

export interface RunRequest {
    id: OperationId;
    files: OperationFile[];
    options: unknown;
}

export type RunReply =
    | { type: 'progress'; progress: OperationProgress }
    | { type: 'done'; result: OperationResult }
    | { type: 'error'; message: string };
