import { ENGINES, runsInNode } from './engineAssets';
import { scriptFontPath } from './scriptFonts';

type Reply =
    | { id: number; type: 'progress'; stage: 'download' | 'start' | 'convert'; loaded?: number; total?: number }
    | { id: number; type: 'done'; data: ArrayBuffer }
    | { id: number; type: 'error'; cause: 'download' | 'start' | 'file'; message: string };

interface OfficeRequest {
    data: Uint8Array;
    name: string;
    format: 'pdf' | 'xlsx';
    filter?: string;
    /** Scripts that need a font of their own. */
    scripts: string[];
    signal?: AbortSignal;
    onProgress?: (label: string, fraction: number | null) => void;
}

const explain = ({ cause, message }: Extract<Reply, { type: 'error' }>, name: string): string => {
    if (cause === 'download') return 'The converter could not be downloaded. Check your connection and try again.';
    if (cause === 'start') return 'The converter could not start. Close other tabs to free memory and try again.';
    if (/password/i.test(message)) return `${name} has a password. Remove it in the program that made the file, then try again.`;
    return `${name} could not be opened. It may be damaged or have a password.`;
};

let worker: Worker | null = null;
let loadedScripts = new Set<string>();
let nextId = 1;

export const stopOffice = () => {
    worker?.terminate();
    worker = null;
    loadedScripts = new Set();
};

/** Converts one file with LibreOffice, which is downloaded once and then kept on the device. */
export const convertOffice = ({ data, name, format, filter, scripts, signal, onProgress }: OfficeRequest): Promise<Uint8Array> => {
    if (runsInNode) return Promise.reject(new Error('Office files are converted in the browser.'));
    if (typeof SharedArrayBuffer === 'undefined' || !self.crossOriginIsolated)
        return Promise.reject(new Error('This browser blocks the shared memory that the converter needs. Update the browser, or open the site in Chrome, Edge, Firefox or Safari.'));
    if (worker && scripts.some((script) => !loadedScripts.has(script))) {
        const all = [...loadedScripts, ...scripts];
        stopOffice();
        scripts = [...new Set(all)];
    }
    if (!worker) {
        worker = new Worker(new URL('../worker/office.worker.js', import.meta.url));
        loadedScripts = new Set(scripts);
    }
    const active = worker;
    const id = nextId;
    nextId += 1;

    return new Promise((resolve, reject) => {
        const finish = (settle: () => void) => {
            active.removeEventListener('message', onMessage);
            active.removeEventListener('error', onError);
            signal?.removeEventListener('abort', onAbort);
            settle();
        };
        const onMessage = ({ data: reply }: MessageEvent<Reply>) => {
            if (reply.id !== id) return;
            if (reply.type === 'done') finish(() => resolve(new Uint8Array(reply.data)));
            else if (reply.type === 'error') {
                stopOffice();
                finish(() => reject(new Error(explain(reply, name))));
            } else if (reply.stage === 'download') {
                const megabytes = (bytes = 0) => Math.round(bytes / 1_048_576);
                onProgress?.(`Getting the converter, once: ${megabytes(reply.loaded)} of ${megabytes(reply.total)} MB`, (reply.loaded ?? 0) / (reply.total || 1));
            } else onProgress?.(reply.stage === 'start' ? 'Starting the converter' : `Converting ${name}`, null);
        };
        const onError = () => {
            stopOffice();
            finish(() => reject(new Error('The converter stopped. Close other tabs to free memory and try again.')));
        };
        const onAbort = () => {
            stopOffice();
            finish(() => reject(new DOMException('Stopped', 'AbortError')));
        };
        active.addEventListener('message', onMessage);
        active.addEventListener('error', onError);
        signal?.addEventListener('abort', onAbort);
        const copy = data.slice().buffer;
        const fonts = ['/fonts/NotoSans-Regular.ttf', '/fonts/NotoSans-Bold.ttf', ...scripts.map(scriptFontPath)];
        active.postMessage({ id, data: copy, name, format, filter, base: ENGINES.office, fonts }, [copy]);
    });
};
