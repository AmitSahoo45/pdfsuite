// Keeps the app working without a network, and quick on a bad one: code and engines are taken from this device once
// they are here. Files of the user never pass through here, except when another app shares one with us: then it waits
// in a cache until the home page picks it up.
const PAGES = 'pages-v1';
const PAYLOADS = 'payloads-v1';
const BUILD = 'build-v1';
const ENGINES = 'engines-v1';
const SHARED = 'shared';
const LIST = '/_next/static/offline.json';
/** Remembers which build is saved, its files, and whether all its pages are here too. */
const SAVED = '/saved';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(Promise.all([
    // The browser asks for the page while this file still starts.
    self.registration.navigationPreload?.enable(),
    self.clients.claim(),
])));

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** The build an answer belongs to. next.config.ts adds it to every answer. */
const buildOf = (response) => response.headers.get('x-build');

const pathOf = (url) => new URL(url).pathname;

const keep = async (name, key, response) => {
    if (response.status === 200) await (await caches.open(name)).put(key, response);
};

/** Answers at once and saves a copy on the side, so a large file shows its progress and a full disk stops nothing. */
const pass = (event, name, key, response) => {
    event.waitUntil(keep(name, key, response.clone()).catch(() => { /* works without a copy */ }));
    return response;
};

const QUIET = 12_000;

/** Fetches a file in full. A connection that breaks or goes quiet is tried again, however slow the others are. */
const reach = async (url, init = {}) => {
    for (let count = 1; ; count += 1) {
        const abort = new AbortController();
        let timer = setTimeout(() => abort.abort(), QUIET);
        try {
            let response = await fetch(url, { ...init, signal: abort.signal });
            // The browser also remembers for a year that a file was missing, which a newer or older version of the site may have.
            if (response.status === 404) response = await fetch(url, { ...init, signal: abort.signal, cache: 'reload' });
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

const forget = async (name, isOld) => {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) if (isOld(request, await cache.match(request))) await cache.delete(request);
};

/** The newest version. The copy that `find` gets takes its place when there is no network, or none that answers in time. */
const newest = (event, name, key, patience, find) => {
    const fresh = (async () => pass(event, name, key, await event.preloadResponse ?? await fetch(event.request)))();
    event.waitUntil(fresh.catch(() => { /* handled below */ }));
    // Asked for at once, before the new one takes its place.
    const old = find(key);
    const instead = async () => await old ?? fresh;
    return Promise.race([fresh, pause(patience).then(instead)]).catch(instead);
};

/** A saved page, if its code is here too. Without it the page would show and do nothing. */
const savedPage = async (path) => {
    const old = await (await caches.open(PAGES)).match(path);
    if (!old) return undefined;
    const code = await caches.open(BUILD);
    // Browsers of today never ask for the polyfills.
    const needs = new Set((await old.clone().text()).match(/\/_next\/static\/(?!chunks\/polyfills)[^"'\\\s?]+\.(?:js|css)/g));
    const found = await Promise.all([...needs].map((file) => code.match(new URL(file, location.origin).href)));
    return found.every(Boolean) ? old : undefined;
};

const page = async (event, url) => {
    let answer;
    try {
        answer = await newest(event, PAGES, url.pathname, 3_000, savedPage);
    } catch {
        return await (await caches.open(PAGES)).match('/offline') ?? Response.error();
    }
    // With a payload of another build Next would load the next page in full, and lose the files that go with it.
    const build = buildOf(answer);
    if (build) event.waitUntil(forget(PAYLOADS, (_, payload) => buildOf(payload) !== build));
    return answer;
};

const savedPayload = async (path) => (await caches.open(PAYLOADS)).match(path);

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
    // What Next loads instead of a page when someone follows a link.
    else if (request.headers.get('rsc') === '1') event.respondWith(newest(event, PAYLOADS, url.pathname, 1_000, savedPayload));
    else if (url.pathname.startsWith('/_next/static/') && url.pathname !== LIST) event.respondWith(stored(event, BUILD));
    else if (/^\/(vendor|fonts)\//.test(url.pathname)) event.respondWith(stored(event, ENGINES));
});

const savedBuild = async () => (await (await caches.open(BUILD)).match(SAVED))?.json();

/** Forgets older versions once the newest is here in full. Not while another window is open: it may still need them. */
const tidy = async ({ folders, scripts }) => {
    const saved = await savedBuild();
    if (saved && !scripts.every((href) => saved.files.includes(href))) return;
    if ((await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).length > 1) return;
    await forget(ENGINES, ({ url }) => !pathOf(url).startsWith('/fonts/') && !folders.some((folder) => pathOf(url).startsWith(`${folder}/`)));
    if (!saved) return;
    const files = new Set(saved.files);
    await forget(BUILD, ({ url }) => pathOf(url) !== SAVED && !files.has(url));
    for (const name of [PAGES, PAYLOADS]) await forget(name, (_, response) => buildOf(response) !== saved.build);
};

/**
 * Saves all code, a few files at a time, and new versions of the pages that are here already. `scripts` are the files on
 * screen: when they are not in the list, the page is older than the site, and so is what it asks for.
 */
const saveAll = async ({ whole, pages, payloads, engines, folders, scripts }, tell) => {
    const { build, files } = await (await reach(LIST, { cache: 'no-cache' })).json();
    const hrefs = files.map((path) => new URL(path, location.origin).href);
    if (!scripts.every((href) => hrefs.includes(href))) { tell({ outdated: true }); return; }
    const saved = await savedBuild();
    if (saved?.build === build && (saved.whole || !whole)) { tell({ done: 1, total: 1 }); return; }

    const cache = await caches.open(PAGES);
    const old = [];
    for (const request of await cache.keys()) if (buildOf(await cache.match(request)) !== build) old.push(pathOf(request.url));
    // Not through the cache of the browser, which would mix up pages and payloads: they have the same address.
    const renew = async (path) => {
        const response = await reach(path, { cache: 'reload' });
        if (response.status === 200) await keep(PAGES, path, response);
        else await cache.delete(path);
    };
    const save = async (name, key, response) => {
        if (response.status !== 200) throw new Error(`${key}: ${response.status}`);
        await keep(name, key, response);
    };
    const missing = async (name, url) => { if (!await (await caches.open(name)).match(url)) await save(name, url, await reach(url)); };
    const jobs = [
        ...hrefs.map((href) => () => missing(BUILD, href)),
        ...engines.map((path) => () => missing(ENGINES, new URL(path, location.origin).href)),
        ...payloads.map((path) => async () => save(PAYLOADS, path, await reach(`${path}?_rsc=saved`, { headers: { rsc: '1' }, cache: 'no-store' }))),
        ...pages.map((path) => async () => save(PAGES, path, await reach(path, { cache: 'reload' }))),
        ...old.filter((path) => !pages.includes(path)).map((path) => () => renew(path)),
    ];
    const total = jobs.length;
    let done = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
            await job();
            done += 1;
            if (done % 5 === 0 && done < total) tell({ done, total });
        }
    }));
    await (await caches.open(BUILD)).put(SAVED, new Response(JSON.stringify({ build, files: hrefs, whole })));
    await tidy({ folders, scripts });
    tell({ done, total });
};

self.addEventListener('message', (event) => {
    const { data, ports: [port] } = event;
    if (data?.type === 'tidy') event.waitUntil(tidy(data));
    if (data?.type === 'save') event.waitUntil(saveAll(data, (progress) => port.postMessage(progress)).catch(() => port.postMessage({ failed: true })));
});
