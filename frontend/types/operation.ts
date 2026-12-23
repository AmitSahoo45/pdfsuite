import type { ToolId } from './tool';

/** What a tool run receives. Rotation is what the user added on the file card, in degrees. */
export interface OperationFile {
    name: string;
    blob: Blob;
    rotation?: number;
}

export interface OperationOutput {
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
}

export interface OperationProgress {
    label: string;
    /** 0 to 1, or null while there is nothing to measure. */
    fraction: number | null;
}

export interface OperationFact {
    label: string;
    value: string;
}

export interface OperationResult {
    outputs: OperationOutput[];
    /** Things the user should know: skipped files, substitutions, limits that were hit. */
    warnings?: string[];
    /** Short facts for the result screen, such as "Saved: 62%". */
    facts?: OperationFact[];
    /** Tool specific data for a custom result view. */
    details?: unknown;
}

export interface OperationContext {
    signal?: AbortSignal;
    onProgress: (progress: OperationProgress) => void;
}

export type Operation<Options> = (
    files: OperationFile[],
    options: Options,
    context: OperationContext,
) => Promise<OperationResult>;

/** Tools whose work is a pure function of files and options, so it can run in a worker and in a workflow. */
export type OperationId = Exclude<ToolId, 'summarize' | 'translate' | 'html-to-pdf'>;

/** Everything the worker can do. The last two are steps of Summarize and Translate. */
export type JobId = OperationId | 'document-text' | 'write-translation';
