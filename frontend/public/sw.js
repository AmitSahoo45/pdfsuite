// Keeps the app working without a network, and quick on a bad one: code and engines are taken from this device once
// they are here. Files of the user never pass through here, except when another app shares one with us: then it waits
// in a cache until the home page picks it up.
const PAGES = 'pages-v1';
const PAYLOADS = 'payloads-v1';
const BUILD = 'build-v1';
const ENGINES = 'engines-v1';
const SHARED = 'shared';
const LIST = '/_next/static/offline.json';
/** Remembers which build is saved, and whether its pages are too. */
const SAVED = '/saved';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(Promise.all([
    // The browser asks for the page while this file still starts.
    self.registration.navigationPreload?.enable(),
    self.clients.claim(),
])));

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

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
const reach = async (url) => {
    for (let count = 1; ; count += 1) {
        const abort = new AbortController();
        let timer = setTimeout(() => abort.abort(), QUIET);
        try {
            const response = await fetch(url, { signal: abort.signal });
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
            if (count >= 3) throw error;
        } finally {
            clearTimeout(timer);
        }
        await pause(count * 400);
    }
};

/** Names of code and engines change with their content, so a copy is never out of date. */
const stored = async (event, name) => {
    const { url } = event.request;
    const old = await (await caches.open(name)).match(url);
    return old ?? pass(event, name, url, await reach(url));
};

/** The newest version of a page. The one seen last takes its place when there is no network, or none that answers in time. */
const newest = async (event, name, key, patience) => {
    const fresh = (async () => pass(event, name, key, await event.preloadResponse ?? await fetch(event.request)))();
    event.waitUntil(fresh.catch(() => { /* handled below */ }));
    const old = await (await caches.open(name)).match(key);
    if (!old) return fresh;
    return Promise.race([fresh, pause(patience).then(() => old)]).catch(() => old);
};

const page = (event, url) => newest(event, PAGES, url.pathname, 3_000)
    .catch(async () => await (await caches.open(PAGES)).match('/offline') ?? Response.error());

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
    if (request.mode === 'navigate') event.respondWith(page(event, url));
    // What Next loads instead of a page when someone follows a link. When it belongs to another build, Next loads the page.
    else if (request.headers.get('rsc') === '1') event.respondWith(newest(event, PAYLOADS, url.pathname, 1_000));
    else if (url.pathname.startsWith('/_next/static/') && url.pathname !== LIST) event.respondWith(stored(event, BUILD));
    else if (/^\/(vendor|fonts)\//.test(url.pathname)) event.respondWith(stored(event, ENGINES));
});

/**
 * Saves all code, a few files at a time, and forgets the code of older builds. `scripts` are the files on screen: when
 * they are not in the list, a newer build is out, and an open page still needs its own.
 */
const saveAll = async ({ pages, payloads, engines, scripts }, tell) => {
    const { build, files } = await (await fetch(LIST, { cache: 'no-cache' })).json();
    const hrefs = files.map((path) => new URL(path, location.origin).href);
    const wanted = new Set(hrefs);
    const isCurrent = scripts.every((href) => wanted.has(href));
    const builds = await caches.open(BUILD);
    const saved = await (await builds.match(SAVED))?.json();
    if (saved?.build === build && (saved.pages || pages.length === 0)) { tell({ done: 1, total: 1 }); return; }
    if (isCurrent) for (const { url } of await builds.keys()) if (!wanted.has(url)) await builds.delete(url);

    const save = async (name, key, response) => {
        if (response.status !== 200) throw new Error(`${key}: ${response.status}`);
        await keep(name, key, response);
    };
    const missing = async (name, url) => { if (!await (await caches.open(name)).match(url)) await save(name, url, await reach(url)); };
    const jobs = [
        ...hrefs.map((href) => () => missing(BUILD, href)),
        ...engines.map((path) => () => missing(ENGINES, new URL(path, location.origin).href)),
        // Not through the cache of the browser, which would mix them up with the pages at the same address.
        ...payloads.map((path) => async () => save(PAYLOADS, path, await fetch(`${path}?_rsc=saved`, { headers: { rsc: '1' }, cache: 'no-store' }))),
        ...pages.map((path) => async () => save(PAGES, path, await fetch(path, { cache: 'reload' }))),
    ];
    const total = jobs.length;
    let done = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
            await job();
            done += 1;
            if (done === total) await builds.put(SAVED, new Response(JSON.stringify({ build, pages: pages.length > 0 })));
            if (done % 5 === 0 || done === total) tell({ done, total });
        }
    }));
};

/** Forgets engines that were replaced, and the oldest code when a lot has added up. */
const tidy = async ({ engines }) => {
    const cache = await caches.open(ENGINES);
    for (const { url } of await cache.keys()) {
        const { pathname } = new URL(url);
        if (!pathname.startsWith('/fonts/') && !engines.some((folder) => pathname.startsWith(`${folder}/`))) await cache.delete(url);
    }
    const builds = await caches.open(BUILD);
    const all = await builds.keys();
    if (all.length > 900) await Promise.all(all.slice(0, 300).map((key) => builds.delete(key)));
};

self.addEventListener('message', (event) => {
    const { data, ports: [port] } = event;
    if (data?.type === 'tidy') event.waitUntil(tidy(data));
    if (data?.type === 'save') event.waitUntil(saveAll(data, (progress) => port.postMessage(progress)).catch(() => port.postMessage({ failed: true })));
});
