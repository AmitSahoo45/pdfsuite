/*
 * LibreOffice in the browser. Classic worker, because Emscripten's glue is loaded with importScripts.
 * It talks to the LibreOfficeKit C functions directly.
 *
 * in:  { id, data: ArrayBuffer, name: 'doc.docx', format: 'pdf', filter?: string, fonts?: string[] }
 *      `fonts` are scripts in /vendor/fonts. LibreOffice reads its fonts once, so only the first request can add them.
 * out: { id, type: 'progress', stage, loaded?, total? } | { id, type: 'done', data } | { id, type: 'error', message }
 */
'use strict';

const BASE = '/vendor/office/';
const CACHE = 'pdfsuite-engines';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

let M = null;
let kit = 0;
let booting = null;
let report = () => {};

const toC = (text) => {
    const bytes = encoder.encode(`${text}\0`);
    const pointer = M._malloc(bytes.length);
    M.HEAPU8.set(bytes, pointer);
    return pointer;
};

const fromC = (pointer) => {
    if (!pointer) return '';
    let end = pointer;
    while (M.HEAPU8[end]) end += 1;
    return decoder.decode(M.HEAPU8.slice(pointer, end));
};

const PDF_OPTIONS = JSON.stringify({ ExportBookmarks: { type: 'boolean', value: 'true' } });

/** Kept in Cache Storage, so the big download happens once and works offline afterwards. */
const fetchEngine = async (file) => {
    const url = BASE + file;
    try {
        const cache = await caches.open(CACHE);
        const hit = await cache.match(url);
        if (hit) return hit;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Could not download the converter (${response.status}).`);
        cache.put(url, response.clone()).catch(() => {});
        return response;
    } catch (error) {
        if (error instanceof Error && error.message.startsWith('Could not')) throw error;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Could not download the converter (${response.status}).`);
        return response;
    }
};

const unpack = (response, onBytes) => response.body
    .pipeThrough(new TransformStream({
        transform(chunk, controller) {
            onBytes(chunk.byteLength);
            controller.enqueue(chunk);
        },
    }))
    .pipeThrough(new DecompressionStream('gzip'));

const boot = async (scripts) => {
    const sizes = await (await fetchEngine('sizes.json')).json();
    const total = sizes['soffice.wasm'].packed + sizes['soffice.data'].packed;
    let loaded = 0;
    const onBytes = (count) => {
        loaded += count;
        report({ stage: 'download', loaded, total });
    };

    const [data, wasm] = await Promise.all([
        fetchEngine('soffice.data.gz').then((response) => new Response(unpack(response, onBytes)).arrayBuffer()),
        fetchEngine('soffice.wasm.gz').then((response) => WebAssembly.compileStreaming(
            new Response(unpack(response, onBytes), { headers: { 'Content-Type': 'application/wasm' } }),
        )),
    ]);
    report({ stage: 'start' });

    await new Promise((resolve, reject) => {
        self.Module = {
            mainScriptUrlOrBlob: `${BASE}soffice.js`,
            locateFile: (file) => BASE + (file.includes('.worker.') ? 'soffice.worker.js' : file),
            getPreloadedPackage: () => data,
            // More threads than Emscripten's pool holds would wait for workers that cannot start.
            preRun: [() => { self.Module.ENV.MAX_CONCURRENCY = '1'; }],
            // main() would start a second office next to the one started through the kit, and the two lock each other.
            noInitialRun: true,
            print: () => {},
            printErr: () => {},
            instantiateWasm: (imports, receive) => {
                WebAssembly.instantiate(wasm, imports).then((instance) => receive(instance, wasm), reject);
                return {};
            },
            onRuntimeInitialized: resolve,
            onAbort: (reason) => reject(new Error(`The converter stopped: ${reason}`)),
        };
        importScripts(`${BASE}soffice.js`);
    });
    M = self.Module;

    for (const dir of ['/tmp', '/tmp/in', '/tmp/out']) {
        try { M.FS.mkdir(dir); } catch { /* already there */ }
    }
    const fonts = [['/fonts/NotoSans-Regular.ttf'], ['/fonts/NotoSans-Bold.ttf'], ...scripts.map((script) => [`/vendor/fonts/${script}.ttf`, `NotoSans-${script}.ttf`])];
    for (const [address, file = address.split('/').pop()] of fonts) {
        try {
            const response = await fetch(address);
            if (!response.ok) continue;
            M.FS.writeFile(`/instdir/share/fonts/truetype/${file}`, new Uint8Array(await response.arrayBuffer()));
        } catch { /* the built-in fonts still work */ }
    }

    const program = toC('/instdir/program');
    kit = M._libreofficekit_hook(program);
    M._free(program);
    if (!kit) throw new Error('The converter could not start.');
};

const convert = ({ data, name, format, filter }) => {
    const extension = name.split('.').pop().toLowerCase();
    const input = `/tmp/in/document.${extension}`;
    const output = `/tmp/out/document.${format}`;
    M.FS.writeFile(input, new Uint8Array(data));

    const inputUrl = toC(`file://${input}`);
    let document = 0;
    try {
        document = M._lok_documentLoad(kit, inputUrl);
        if (!document) throw new Error(fromC(M._lok_getError(kit)) || 'load');

        const args = [toC(`file://${output}`), toC(format), toC(filter || (format === 'pdf' ? PDF_OPTIONS : ''))];
        const saved = M._lok_documentSaveAs(document, ...args);
        args.forEach((pointer) => M._free(pointer));
        if (!saved) throw new Error(fromC(M._lok_getError(kit)) || 'save');

        // The heap is shared between threads; copy out of it before posting.
        const bytes = M.FS.readFile(output);
        const copy = new Uint8Array(bytes.length);
        copy.set(bytes);
        return copy.buffer;
    } finally {
        M._free(inputUrl);
        if (document) M._lok_documentDestroy(document);
        for (const file of [input, output]) {
            try { M.FS.unlink(file); } catch { /* never written */ }
        }
    }
};

let queue = Promise.resolve();
self.onmessage = (event) => {
    const request = event.data;
    if (!request || typeof request.id !== 'number') return;
    queue = queue.then(async () => {
        report = (progress) => postMessage({ id: request.id, type: 'progress', ...progress });
        try {
            booting ??= boot(request.fonts || []);
            await booting;
            report({ stage: 'convert' });
            const data = convert(request);
            postMessage({ id: request.id, type: 'done', data }, [data]);
        } catch (error) {
            if (!kit) booting = null;
            postMessage({ id: request.id, type: 'error', message: error instanceof Error ? error.message : String(error) });
        }
    });
};
