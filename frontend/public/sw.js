// Keeps the app working without a network. Files of the user never pass through here, except when
// another app shares one with us: then it waits in a cache until the home page picks it up.
const PAGES = 'pages-v1';
const BUILD = 'build-v1';
const ENGINES = 'engines-v1';
const SHARED = 'shared';
const LIST = '/_next/static/offline.json';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const keep = async (name, key, response) => {
    if (response.ok && response.status === 200) await (await caches.open(name)).put(key, response.clone());
    return response;
};

/** Answers at once and saves a copy on the side, so a large file shows its progress and a full disk stops nothing. */
const pass = (event, name, key, response) => {
    event.waitUntil(keep(name, key, response.clone()).catch(() => { /* works without a copy */ }));
    return response;
};

const QUIET = 12_000;

/** Fetches a file in full. A connection that breaks or goes quiet is tried again, however slow the others are. */
const reach = async (url, init = {}, tries = 3) => {
    for (let count = 1; ; count += 1) {
        const abort = new AbortController();
        let timer = setTimeout(() => abort.abort(), QUIET);
        try {
            const response = await fetch(url, { ...init, signal: abort.signal });
            // The office converter goes on in pieces, and its worker continues a download that stops.
            if (response.status !== 200 || url.endsWith('.gz')) return response;
            const reader = response.body.getReader();
            const chunks = [];
            for (;;) {
                clearTimeout(timer);
                timer = setTimeout(() => abort.abort(), QUIET);
                const { done, value } = await reader.read();
                if (done) break;
                chunks.push(value);
            }
            return new Response(new Blob(chunks), { status: 200, headers: response.headers });
        } catch (error) {
            if (count >= tries) throw error;
        } finally {
            clearTimeout(timer);
        }
        await new Promise((done) => setTimeout(done, count * 400));
    }
};

/** Pages: the newest version when there is a network, the last one seen when there is not. */
const page = async (event, url) => {
    try {
        return pass(event, PAGES, url.pathname, await fetch(event.request));
    } catch {
        const cache = await caches.open(PAGES);
        return await cache.match(url.pathname) ?? await cache.match('/offline') ?? Response.error();
    }
};

/** Names of build files contain a hash, so a copy is never out of date. */
const build = async (event) => {
    const { request } = event;
    const cache = await caches.open(BUILD);
    const old = await cache.match(request.url);
    if (old) return old;
    const fresh = pass(event, BUILD, request.url, await reach(request.url));
    // Files of versions long gone add up; the oldest come first.
    const all = await cache.keys();
    if (all.length > 900) await Promise.all(all.slice(0, 300).map((key) => cache.delete(key)));
    return fresh;
};

/** Engines are large. The server is asked whether ours is still current, and only sends it again when not. */
const engine = async (request, save) => {
    const cache = await caches.open(ENGINES);
    const old = await cache.match(request.url);
    try {
        const tag = old?.headers.get('etag');
        const fresh = await reach(request.url, tag ? { headers: { 'If-None-Match': tag }, cache: 'no-store' } : {}, old ? 1 : 3);
        if (fresh.status === 304) return old;
        return await save(ENGINES, request.url, fresh);
    } catch (error) {
        if (old) return old;
        throw error;
    }
};

const receive = async (request) => {
    const files = (await request.formData()).getAll('files').filter((file) => file instanceof File);
    await caches.delete(SHARED);
    const cache = await caches.open(SHARED);
    await Promise.all(files.map((file, index) => cache.put(`/shared/${index}`, new Response(file, { headers: { 'content-type': file.type, 'x-name': encodeURIComponent(file.name) } }))));
    return Response.redirect('/?shared', 303);
};

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (url.origin !== location.origin) return;
    if (request.method === 'POST' && url.pathname === '/open') { event.respondWith(receive(request)); return; }
    if (request.method !== 'GET' || request.headers.has('range')) return;
    if (request.mode === 'navigate') { event.respondWith(page(event, url)); return; }
    if (url.pathname === LIST) return;
    if (url.pathname.startsWith('/_next/static/')) { event.respondWith(build(event)); return; }
    if (/^\/(vendor|fonts|workers|icons)\//.test(url.pathname)) event.respondWith(engine(request, (...copy) => pass(event, ...copy)));
});

/** Saves every page and all code, a few at a time, and forgets code of older versions. */
const saveAll = async ({ pages, engines }, tell) => {
    const files = (await (await fetch(LIST, { cache: 'reload' })).json()).map((path) => new URL(path, location.origin).href);
    const builds = await caches.open(BUILD);
    const wanted = new Set(files);
    for (const request of await builds.keys()) if (!wanted.has(request.url)) await builds.delete(request);
    const jobs = [
        ...pages.map((path) => async () => keep(PAGES, path, await fetch(path, { cache: 'reload' }))),
        ...files.map((href) => async () => { if (!await builds.match(href)) await keep(BUILD, href, await reach(href)); }),
        ...engines.map((path) => () => engine(new Request(new URL(path, location.origin)), keep)),
    ];
    const total = jobs.length;
    let done = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
            await job();
            done += 1;
            if (done % 5 === 0 || done === total) tell({ done, total });
        }
    }));
};

self.addEventListener('message', (event) => {
    if (event.data?.type !== 'save-all') return;
    const [port] = event.ports;
    event.waitUntil(saveAll(event.data, (progress) => port.postMessage(progress)).catch(() => port.postMessage({ failed: true })));
});
