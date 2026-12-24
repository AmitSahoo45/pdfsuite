import type { JobId, OperationContext, OperationFile, OperationResult } from '@/types/operation';
import type { RunReply, RunRequest, WarmRequest } from '@/types/runner';

import { ConnectionError } from './connection';

const aborted = () => new DOMException('Stopped', 'AbortError');

const startWorker = () => new Worker(new URL('../worker/operation.worker.ts', import.meta.url));

/** A worker that waits with the code of one job loaded. */
let spare: { id: JobId; worker: Worker } | null = null;

export const dropSpare = (): void => {
    spare?.worker.terminate();
    spare = null;
};

/** Starts a worker for a job that will probably follow, so the job itself begins at once. */
export const warmOperation = (id: JobId): void => {
    if (spare?.id === id) return;
    dropSpare();
    const worker = startWorker();
    spare = { id, worker };
    // The job starts its own worker then, and reports what went wrong.
    worker.onerror = (event) => {
        event.preventDefault();
        if (spare?.worker === worker) dropSpare();
    };
    worker.postMessage({ warm: id } satisfies WarmRequest);
};

const takeWorker = (id: JobId): Worker => {
    if (spare?.id !== id) return startWorker();
    const { worker } = spare;
    spare = null;
    return worker;
};

/** Runs a tool in its own worker, so the page stays responsive and a cancel takes effect at once. */
export const runOperation = (id: JobId, files: OperationFile[], options: unknown, { signal, onProgress }: OperationContext): Promise<OperationResult> =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(aborted()); return; }
        const worker = takeWorker(id);
        const finish = (settle: () => void) => {
            signal?.removeEventListener('abort', stop);
            worker.terminate();
            settle();
        };
        const stop = () => finish(() => reject(aborted()));
        signal?.addEventListener('abort', stop);
        worker.onmessage = ({ data }: MessageEvent<RunReply>) => {
            if (data.type === 'progress') onProgress(data.progress);
            else if (data.type === 'done') finish(() => resolve(data.result));
            else finish(() => reject(data.offline ? new ConnectionError(data.message) : new Error(data.message)));
        };
        worker.onerror = (event) => {
            event.preventDefault();
            finish(() => reject(new ConnectionError('This tool could not start. Check your connection and reload the page.')));
        };
        worker.postMessage({ id, files: files.map(({ name, blob, rotation }) => ({ name, blob, rotation })), options } satisfies RunRequest);
    });
