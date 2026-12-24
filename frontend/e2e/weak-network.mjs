// Uses tools while the connection freezes or breaks: node e2e/weak-network.mjs [office|code] [part of a name] (the app must be running at TARGET, default localhost:3111)
import http from 'node:http';

const TARGET = new URL(process.env.TARGET ?? 'http://localhost:3111');
const [, , part, only = ''] = process.argv;
// Both parts can run at the same time.
const PORT = part === 'code' ? 3117 : 3113;
process.env.BASE_URL = `http://localhost:${PORT}`;
const { addFiles, launch, open, result } = await import('./browser.mjs');
const { makeFixtures } = await import('./fixtures.mjs');
const f = await makeFixtures();

let mode = 'freeze';
let last = 0;
const ranges = [];
const seen = new Map();
const late = new Set();
/** Passes everything on, but stops each engine file after 10 MB the first time, or cuts off some or all requests. */
const proxy = http.createServer((request, answer) => {
    last = Date.now();
    if (mode === 'gone') { late.add(request.url); request.socket.destroy(); return; }
    const engine = (mode === 'freeze' || mode === 'cut') && /soffice\.\w+\.gz$/.test(request.url);
    if (engine && request.headers.range) ranges.push(request.headers.range);
    if (engine && mode === 'cut') { request.socket.destroy(); return; }
    if (mode === 'drop' && /^\/(_next\/static|vendor)\//.test(request.url)) {
        const count = (seen.get(request.url) ?? 0) + 1;
        seen.set(request.url, count);
        if (count === 1) { request.socket.destroy(); return; }
    }
    const onward = http.request({ hostname: TARGET.hostname, port: TARGET.port, path: request.url, method: request.method, headers: request.headers }, (reply) => {
        answer.writeHead(reply.statusCode, reply.headers);
        let sent = 0;
        reply.on('data', (chunk) => {
            if (engine && !request.headers.range && sent > 10_000_000) return;
            sent += chunk.length;
            if (!answer.write(chunk)) { reply.pause(); answer.once('drain', () => reply.resume()); }
        });
        reply.on('end', () => { if (!engine || request.headers.range) answer.end(); });
    });
    onward.on('error', () => answer.destroy());
    request.pipe(onward);
}).listen(PORT);

/** The page that is on screen was drawn, on tools that show pages. */
const drawn = () => {
    const [first] = document.querySelectorAll('#main canvas');
    return !document.querySelector('#main [role=alert]') && (!first || first.classList.contains('drawn'));
};

const runTool = async (page, files, timeout, before) => {
    await addFiles(page, files);
    if (before) await before(page);
    await page.waitForFunction(() => { const go = document.querySelector('[aria-describedby=run-hint]'); return go && !go.disabled; }, { timeout: 40_000 });
    await page.$eval('[aria-describedby=run-hint]', (go) => go.click());
    return result(page, timeout);
};

const convert = async () => {
    const browser = await launch();
    try {
        return await runTool(await open(browser, 'word-to-pdf'), [f.letter], 90_000);
    } finally { await browser.close(); }
};

/** Until nothing was asked for in the last four seconds. On a busy computer the next part can come after two. */
const quiet = async () => { while (Date.now() - last < 4_000) await new Promise((done) => setTimeout(done, 100)); };

let failed = 0;
const check = async (group, name, test) => {
    if ((part && part !== group) || !name.includes(only)) return;
    const started = Date.now();
    try { await test(); console.log(`ok      ${name}  ${((Date.now() - started) / 1000).toFixed(1)} s`); } catch (error) { failed += 1; console.log(`FAILED  ${name}: ${error.message}`); }
};
await check('office', 'a frozen download continues where it stopped', async () => {
    const { ok, title } = await convert();
    if (!ok) throw new Error(title);
    if (ranges.length !== 2) throw new Error(`continued ${ranges.length} times, not once for each file`);
});
mode = 'cut';
await check('office', 'a broken connection is not blamed on the file', async () => {
    const { ok, title } = await convert();
    if (ok || !title.includes('Check your connection')) throw new Error(title);
});
await check('code', 'code that did not arrive is fetched again', async () => {
    mode = 'none';
    const browser = await launch();
    try {
        // This visitor saves data, so nothing is there ahead of time.
        const page = await open(browser, 'merge-pdf', { start: () => { Object.defineProperty(navigator, 'connection', { value: { saveData: true } }); } });
        await page.waitForFunction(() => navigator.serviceWorker.controller, { timeout: 20_000 });
        mode = 'drop';
        const { ok, title } = await runTool(page, [f.report, f.report2], 40_000);
        if (!ok) throw new Error(title);
        if (seen.size === 0) throw new Error('nothing was dropped');
    } finally { await browser.close(); }
});
const READY = {
    'merge-pdf': [f.report, f.report2], 'compress-pdf': [f.report], 'pdf-to-jpg': [f.report], 'pdf-to-word': [f.report], 'image-to-pdf': [f.photo],
    'page-numbers': [f.report], 'watermark-pdf': [f.report], 'organize-pdf': [f.report], 'rotate-pdf': [f.report], 'split-pdf': [f.report],
};
const ready = (slug) => async (page) => {
    await page.waitForFunction(drawn, { timeout: 20_000 }).catch(() => { throw new Error('the pages of the file were not shown'); });
    if (slug === 'split-pdf') await page.type('#main input[type=text], #main input:not([type])', '1-2, 3');
};
const browser = await launch();
for (const [slug, files] of Object.entries(READY))
    await check('code', `${slug} needs no network once it was open for a moment`, async () => {
        mode = 'none';
        late.clear();
        // Each visitor starts with nothing on the device.
        const context = await browser.createBrowserContext();
        try {
            const page = await open(context, slug);
            await quiet();
            mode = 'gone';
            const { ok, title } = await runTool(page, files, 40_000, ready(slug));
            if (!ok) throw new Error(`${title} (asked for ${[...late].join(', ')})`);
        } finally { await context.close(); }
    });
await browser.close();
proxy.close();
proxy.closeAllConnections();
process.exit(failed ? 1 : 0);
