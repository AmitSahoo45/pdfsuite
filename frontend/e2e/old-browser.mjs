// Tools in an older browser, played by Chrome without what came after Safari 16.4 (March 2023): node e2e/old-browser.mjs [slug]...
// Starts and stops its own server on PORT, default 3118, so build first.
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT ?? 3118);

/** Runs first on the page and in every worker. */
const takeAway = () => {
    if (globalThis.isOld) return;
    globalThis.isOld = true;
    const iterator = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
    const later = [
        [Promise, ['withResolvers', 'try']],
        [URL, ['parse', 'canParse']],
        [Uint8Array, ['fromBase64', 'fromHex']],
        [Uint8Array.prototype, ['toBase64', 'toHex', 'setFromBase64', 'setFromHex']],
        [Set.prototype, ['union', 'intersection', 'difference', 'symmetricDifference', 'isSubsetOf', 'isSupersetOf', 'isDisjointFrom']],
        [Map.prototype, ['getOrInsert', 'getOrInsertComputed']],
        [iterator, ['map', 'filter', 'take', 'drop', 'flatMap', 'reduce', 'toArray', 'forEach', 'some', 'every', 'find']],
        [Object, ['groupBy']],
        [Map, ['groupBy']],
        [Math, ['sumPrecise', 'f16round']],
        [RegExp, ['escape']],
        [Error, ['isError']],
        [globalThis.AbortSignal, ['any']],
        [globalThis.Response?.prototype, ['bytes']],
        [globalThis.Blob?.prototype, ['bytes']],
        [globalThis.Element?.prototype, ['checkVisibility']],
        [globalThis.ReadableStream?.prototype, ['values', Symbol.asyncIterator]],
        [globalThis, ['Iterator', 'Float16Array', 'ImageDecoder', 'VideoFrame', 'requestIdleCallback', 'cancelIdleCallback', 'scheduler', 'showSaveFilePicker', 'showOpenFilePicker']],
    ];
    for (const [from, names] of later) for (const name of names) if (from) delete from[name];
};

const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', `${PORT}`], { stdio: 'ignore' });
const proxy = http.createServer((request, answer) => {
    const onward = http.request({ hostname: 'localhost', port: PORT, path: request.url, method: request.method, headers: { ...request.headers, 'accept-encoding': 'identity' } }, (reply) => {
        const isCode = /javascript/.test(reply.headers['content-type'] ?? '');
        const headers = { ...reply.headers };
        if (isCode) delete headers['content-length'];
        answer.writeHead(reply.statusCode, headers);
        if (isCode) answer.write(`(${takeAway})();\n`);
        reply.pipe(answer);
    });
    onward.on('error', () => answer.destroy());
    request.pipe(onward);
}).listen(PORT + 1);

for (let tries = 0; tries < 60 && !(await fetch(`http://localhost:${PORT}/`).catch(() => null)); tries += 1) await new Promise((done) => setTimeout(done, 500));
const tests = spawn(process.execPath, [fileURLToPath(new URL('tools.mjs', import.meta.url)), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, BASE_URL: `http://localhost:${PORT + 1}` } });
const code = await new Promise((done) => tests.on('exit', done));
proxy.close();
server.kill();
process.exit(code ?? 1);
