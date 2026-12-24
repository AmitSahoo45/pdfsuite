import engines from '@/constants/engines.json';

/** Folders of the engines, written by scripts/vendor.mjs. A name changes with the version, so a kept copy is never out of date. */
export const ENGINES = engines;

/** Loads files from /public in the browser, in workers and in Node tests. */
const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node) && typeof window === 'undefined'
    && typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === 'undefined';

export const runsInNode = isNode;

const readFromDisk = async (path: string): Promise<Uint8Array> => {
    const fs = await import(/* webpackIgnore: true */ 'node:fs/promises');
    return new Uint8Array(await fs.readFile(`${process.cwd()}/public${path}`));
};

/** The service worker keeps a copy: downloaded once, then available offline. */
export const fetchEngineFile = async (path: string): Promise<Response> => {
    let response = await fetch(path);
    // The browser also remembers for a year that a file was missing, which a newer or older version of the site may have.
    if (response.status === 404) response = await fetch(path, { cache: 'reload' });
    if (!response.ok) throw new Error(`Could not load ${path.split('/').pop()} (${response.status}). Check your connection and try again.`);
    return response;
};

export const loadAsset = async (path: string): Promise<Uint8Array> =>
    isNode ? readFromDisk(path) : new Uint8Array(await (await fetchEngineFile(path)).arrayBuffer());

/** Base address for pdf.js, which wants URLs in the browser and paths in Node. */
export const assetBase = (path: string): string =>
    isNode ? `${process.cwd().replace(/\\/g, '/')}/public${path}` : new URL(path, self.location.origin).href;
