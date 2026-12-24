/// <reference lib="webworker" />
import { isConnectionProblem } from '@/lib/connection';
import { loadOperation, warmOperation } from '@/service/operations';
import type { RunReply, RunRequest, WarmRequest } from '@/types/runner';

declare const self: DedicatedWorkerGlobalScope;

const reply = (message: RunReply, transfer: Transferable[] = []) => self.postMessage(message, transfer);

/** One worker does one job. Cancelling ends the worker, which also ends the engines it started. */
self.onmessage = async ({ data }: MessageEvent<RunRequest | WarmRequest>) => {
    if ('warm' in data) {
        // The job loads again what did not arrive, and says so when that fails too.
        warmOperation(data.warm).catch(() => { });
        return;
    }
    try {
        const run = await loadOperation(data.id);
        const result = await run(data.files, data.options, { onProgress: (progress) => reply({ type: 'progress', progress }) });
        const buffers = new Set<ArrayBuffer>();
        for (const output of result.outputs) {
            // Memory of a WebAssembly engine cannot be handed over; a copy can.
            if (!(output.bytes.buffer instanceof ArrayBuffer) || output.bytes.byteLength !== output.bytes.buffer.byteLength) output.bytes = output.bytes.slice();
            buffers.add(output.bytes.buffer as ArrayBuffer);
        }
        reply({ type: 'done', result }, [...buffers]);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const memory = error instanceof RangeError || /out of memory|allocation failed|array buffer/i.test(message);
        const offline = !memory && isConnectionProblem(error);
        // Without a message there is nothing to show; the console then holds the cause.
        if (!message) console.error(error);
        reply({ type: 'error', offline, message: memory ? 'This browser ran out of memory. Close other tabs, or split the file first.' : offline ? 'A part of this tool could not be downloaded. Check your connection and try again.' : message || 'This file could not be processed.' });
    }
};
