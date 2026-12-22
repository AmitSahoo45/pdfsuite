import { TOOL_LIST, toolPath } from '@/constants/tools';

const PAGES = ['/', '/workflows', '/privacy', '/licenses', '/offline', ...TOOL_LIST.map(({ id }) => toolPath(id))];
const FONTS = ['/fonts/NotoSans-Regular.ttf', '/fonts/NotoSans-Bold.ttf'];

const DONE = 'pdfsuite:offline';

export const canWorkOffline = (): boolean => 'serviceWorker' in navigator && process.env.NODE_ENV === 'production';

export const isSavedOffline = (): boolean => {
    try {
        return localStorage.getItem(DONE) !== null;
    } catch {
        return false;
    }
};

/** Puts the tools on this device; OCR and the office converter are kept once they were used. Resolves when all of it is there. */
export const saveOffline = async (onProgress: (fraction: number) => void): Promise<void> => {
    const { active } = await navigator.serviceWorker.ready;
    if (!active) throw new Error('The offline helper is not running.');
    // Asks the browser not to clear our files when space gets short.
    await navigator.storage?.persist?.().catch(() => false);
    const engines = await (await fetch('/vendor/offline.json')).json() as string[];
    await new Promise<void>((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }: MessageEvent<{ done: number; total: number } | { failed: true }>) => {
            if ('failed' in data) { reject(new Error('Not everything could be saved.')); return; }
            onProgress(data.done / data.total);
            if (data.done === data.total) resolve();
        };
        active.postMessage({ type: 'save-all', pages: PAGES, engines: [...engines, ...FONTS] }, [port2]);
    });
    try {
        localStorage.setItem(DONE, new Date().toISOString());
    } catch {
        // Only the button would offer it again.
    }
};

/** Files another app shared with us, waiting in a cache. */
export const takeSharedFiles = async (): Promise<File[]> => {
    if (!('caches' in window) || !await caches.has('shared')) return [];
    const cache = await caches.open('shared');
    const files: File[] = [];
    for (const request of await cache.keys()) {
        const response = await cache.match(request);
        if (response) files.push(new File([await response.blob()], decodeURIComponent(response.headers.get('x-name') ?? 'file'), { type: response.headers.get('content-type') ?? '' }));
    }
    await caches.delete('shared');
    return files;
};
