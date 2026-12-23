import { TOOL_LIST, toolPath } from '@/constants/tools';

import { ENGINES } from './engineAssets';

const PAGES = ['/', '/workflows', '/privacy', '/licenses', '/offline', ...TOOL_LIST.map(({ id }) => toolPath(id))];
const FONTS = ['/fonts/NotoSans-Regular.ttf', '/fonts/NotoSans-Bold.ttf'];

const DONE = 'pdfsuite:offline';

export const canWorkOffline = (): boolean => 'serviceWorker' in navigator && process.env.NODE_ENV === 'production';

/** The visitor asked their browser to use less data. */
export const savesData = (): boolean => (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;

export const isSavedOffline = (): boolean => {
    try {
        return localStorage.getItem(DONE) !== null;
    } catch {
        return false;
    }
};

const helper = async (): Promise<ServiceWorker> => {
    const { active } = await navigator.serviceWorker.ready;
    if (!active) throw new Error('The offline helper is not running.');
    return active;
};

const filesOf = async (folder: string): Promise<string[]> => (await (await fetch(`${folder}/files.json`)).json() as string[]).map((name) => `${folder}/${name}`);

/** Hands a list to the offline helper. Resolves when everything on it is on this device. */
const save = async (wish: { pages: string[]; payloads: string[]; engines: string[] }, onProgress: (fraction: number) => void): Promise<void> => {
    const active = await helper();
    const scripts = [...document.scripts].map(({ src }) => src).filter((src) => src.includes('/_next/static/'));
    await new Promise<void>((resolve, reject) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }: MessageEvent<{ done: number; total: number } | { failed: true }>) => {
            if ('failed' in data) { reject(new Error('Not everything could be saved.')); return; }
            onProgress(data.done / data.total);
            if (data.done === data.total) resolve();
        };
        active.postMessage({ type: 'save', ...wish, scripts }, [port2]);
    });
};

/** Puts the tools on this device for work without a network. OCR and the office converter are large, and kept once they were used. */
export const saveOffline = async (onProgress: (fraction: number) => void): Promise<void> => {
    // Asks the browser not to clear our files when space gets short.
    await navigator.storage?.persist?.().catch(() => false);
    const engines = (await Promise.all([ENGINES.pdfjs, ENGINES.qpdf].map(filesOf))).flat();
    await save({ pages: PAGES, payloads: PAGES, engines: [...engines, ...FONTS] }, onProgress);
    try {
        localStorage.setItem(DONE, new Date().toISOString());
    } catch {
        // Only the button would offer it again.
    }
};

let asked = false;

/** Someone uses a tool: gets the code of the others too, about 3 MB, so that none of them has to wait for the network later. */
export const saveCode = (): void => {
    if (asked || !canWorkOffline() || savesData()) return;
    asked = true;
    void (async () => {
        const reader = (await filesOf(ENGINES.pdfjs)).filter((path) => !/\/(cmaps|standard_fonts)\/|nowasm/.test(path));
        await save({ pages: [], payloads: PAGES, engines: [...reader, ...await filesOf(ENGINES.qpdf)] }, () => { });
    })().catch(() => { asked = false; });
};

/** Forgets engines that a newer version of the site replaced. */
export const tidyOffline = async (): Promise<void> => (await helper()).postMessage({ type: 'tidy', engines: Object.values(ENGINES) });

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
