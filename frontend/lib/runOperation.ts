import type { OperationContext, OperationFile, OperationId, OperationResult } from '@/types/operation';
import type { RunReply, RunRequest } from '@/types/runner';

const aborted = () => new DOMException('Stopped', 'AbortError');

/** Runs a tool in its own worker, so the page stays responsive and a cancel takes effect at once. */
export const runOperation = (id: OperationId, files: OperationFile[], options: unknown, { signal, onProgress }: OperationContext): Promise<OperationResult> =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(aborted()); return; }
        const worker = new Worker(new URL('../worker/operation.worker.ts', import.meta.url));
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
            else finish(() => reject(new Error(data.message)));
        };
        worker.onerror = (event) => {
            event.preventDefault();
            finish(() => reject(new Error('This tool could not start. Check your connection and reload the page.')));
        };
        worker.postMessage({ id, files: files.map(({ name, blob, rotation }) => ({ name, blob, rotation })), options } satisfies RunRequest);
    });
