// Converts a Word file while the connection freezes or breaks: node e2e/weak-network.mjs (the app must be running at TARGET, default localhost:3111)
import http from 'node:http';

const TARGET = new URL(process.env.TARGET ?? 'http://localhost:3111');
process.env.BASE_URL = 'http://localhost:3113';
const { addFiles, launch, open, result } = await import('./browser.mjs');
const { makeFixtures } = await import('./fixtures.mjs');
const f = await makeFixtures();

let mode = 'freeze';
const ranges = [];
/** Passes everything on, but stops each engine file after 10 MB the first time, or cuts it off every time. */
const proxy = http.createServer((request, answer) => {
    const engine = /soffice\.\w+\.gz$/.test(request.url);
    if (engine && request.headers.range) ranges.push(request.headers.range);
    if (engine && mode === 'cut') { request.socket.destroy(); return; }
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
}).listen(3113);

const convert = async () => {
    const browser = await launch();
    try {
        const page = await open(browser, 'word-to-pdf');
        await addFiles(page, [f.letter]);
        await page.waitForFunction(() => { const go = document.querySelector('[aria-describedby=run-hint]'); return go && !go.disabled; }, { timeout: 30_000 });
        await page.$eval('[aria-describedby=run-hint]', (go) => go.click());
        return await result(page, 90_000);
    } finally { await browser.close(); }
};

let failed = 0;
const check = async (name, test) => {
    const started = Date.now();
    try { await test(); console.log(`ok      ${name}  ${((Date.now() - started) / 1000).toFixed(1)} s`); } catch (error) { failed += 1; console.log(`FAILED  ${name}: ${error.message}`); }
};
await check('a frozen download continues where it stopped', async () => {
    const { ok, title } = await convert();
    if (!ok) throw new Error(title);
    if (ranges.length !== 2) throw new Error(`continued ${ranges.length} times, not once for each file`);
});
mode = 'cut';
await check('a broken connection is not blamed on the file', async () => {
    const { ok, title } = await convert();
    if (ok || !title.includes('Check your connection')) throw new Error(title);
});
proxy.close();
proxy.closeAllConnections();
process.exit(failed ? 1 : 0);
