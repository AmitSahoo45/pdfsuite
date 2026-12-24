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

/** The page is older than the site, so it cannot say what to save. */
export class OutdatedPageError extends Error { }

/** The newest offline helper, once it runs. An older one may not understand us. */
const newestHelper = async (): Promise<ServiceWorker> => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update().catch(() => { /* without a network, the one that runs is the newest we can get */ });
    const helper = registration.installing ?? registration.waiting ?? registration.active;
    if (!helper) throw new Error('The offline helper is not running.');
    if (helper !== registration.active) await new Promise<void>((resolve, reject) => {
        helper.addEventListener('statechange', () => {
            if (helper.state === 'activated') resolve();
            if (helper.state === 'redundant') reject(new Error('The offline helper did not start.'));
        });
    });
    return helper;
};

const filesOf = async (folder: string): Promise<string[]> => (await (await fetch(`${folder}/files.json`)).json() as string[]).map((name) => `${folder}/${name}`);

/** What this page runs on: its code and the folders of its engines. */
const version = () => ({
    scripts: [...document.scripts].map(({ src }) => src).filter((src) => /\/_next\/static\/(?!chunks\/polyfills)/.test(src)),
    folders: Object.values(ENGINES),
});

interface Wish {
    /** All pages are on the list, not only a few. */
    whole: boolean;
    pages: string[];
    payloads: string[];
    engines: string[];
}

/** Longer than the helper tries to get one file. */
const SILENCE = 90_000;

/** Hands a list to the offline helper. Resolves when everything on it is on this device. */
const save = async (wish: Wish, onProgress: (fraction: number) => void): Promise<void> => {
    const helper = await newestHelper();
    let timer = 0;
    await new Promise<void>((resolve, reject) => {
        const wait = () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => reject(new Error('The offline helper does not answer.')), SILENCE);
        };
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }: MessageEvent<{ done: number; total: number } | { failed: true } | { outdated: true }>) => {
            wait();
            if ('outdated' in data) reject(new OutdatedPageError());
            else if ('failed' in data) reject(new Error('Not everything could be saved.'));
            else {
                onProgress(data.done / data.total);
                if (data.done === data.total) resolve();
            }
        };
        wait();
        helper.postMessage({ type: 'save', ...wish, ...version() }, [port2]);
    }).finally(() => window.clearTimeout(timer));
};

/** Puts the tools on this device for work without a network. OCR and the office converter are large, and kept once they were used. */
export const saveOffline = async (onProgress: (fraction: number) => void): Promise<void> => {
    // Asks the browser not to clear our files when space gets short.
    await navigator.storage?.persist?.().catch(() => false);
    const engines = (await Promise.all([ENGINES.pdfjs, ENGINES.qpdf].map(filesOf))).flat();
    await save({ whole: true, pages: PAGES, payloads: PAGES, engines: [...engines, ...FONTS] }, onProgress);
    try {
        localStorage.setItem(DONE, new Date().toISOString());
    } catch {
        // Only the button would offer it again.
    }
};

let asked = false;

/** Someone uses a tool: gets the code of the others too, about 4 MB, so that none of them has to wait for the network later. */
export const saveCode = (): void => {
    if (asked || !canWorkOffline() || savesData()) return;
    asked = true;
    void (async () => {
        const reader = (await filesOf(ENGINES.pdfjs)).filter((path) => !/\/(cmaps|standard_fonts)\/|nowasm/.test(path));
        // This page may have come before the helper was there to keep it.
        await save({ whole: false, pages: [window.location.pathname, '/offline'], payloads: PAGES, engines: [...reader, ...await filesOf(ENGINES.qpdf), ...FONTS] }, () => { });
    })().catch(() => { asked = false; });
};

/** Forgets what a newer version of the site replaced. */
export const tidyOffline = async (): Promise<void> => (await navigator.serviceWorker.ready).active?.postMessage({ type: 'tidy', ...version() });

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
