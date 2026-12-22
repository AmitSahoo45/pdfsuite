/** Loads files from /public in the browser, in workers and in Node tests. */
const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node) && typeof window === 'undefined'
    && typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === 'undefined';

export const ENGINE_CACHE = 'pdfsuite-engines';

export const runsInNode = isNode;

const readFromDisk = async (path: string): Promise<Uint8Array> => {
    const fs = await import(/* webpackIgnore: true */ 'node:fs/promises');
    return new Uint8Array(await fs.readFile(`${process.cwd()}/public${path}`));
};

/** Engines are kept in Cache Storage: downloaded once, then available offline. */
export const fetchEngineFile = async (path: string): Promise<Response> => {
    const load = async () => {
        const response = await fetch(path);
        if (!response.ok) throw new Error(`Could not load ${path.split('/').pop()} (${response.status}). Check your connection and try again.`);
        return response;
    };

    if (typeof caches === 'undefined') return load();
    const cache = await caches.open(ENGINE_CACHE).catch(() => null);
    if (!cache) return load();
    const hit = await cache.match(path);
    if (hit) return hit;
    const response = await load();
    cache.put(path, response.clone()).catch(() => { /* storage full: works, just not offline */ });
    return response;
};

export const loadAsset = async (path: string): Promise<Uint8Array> =>
    isNode ? readFromDisk(path) : new Uint8Array(await (await fetchEngineFile(path)).arrayBuffer());

/** Base address for pdf.js, which wants URLs in the browser and paths in Node. */
export const assetBase = (path: string): string =>
    isNode ? `${process.cwd().replace(/\\/g, '/')}/public${path}` : new URL(path, self.location.origin).href;
