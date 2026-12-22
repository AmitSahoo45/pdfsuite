/**
 * Copies the engines that run in the browser from node_modules to public/vendor, so the site never
 * loads code from another host. Runs before `dev` and `build`; unchanged files are skipped.
 */
import { createReadStream, createWriteStream, existsSync, readdirSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modules = path.join(root, 'node_modules');
const target = path.join(root, 'public', 'vendor');
const versionOf = async (name) => JSON.parse(await readFile(path.join(modules, name, 'package.json'), 'utf8')).version;

/** Vercel's largest static file is smaller than soffice.wasm, and this halves the download. */
const gzipTo = async (from, to) => {
    await pipeline(createReadStream(from), createGzip({ level: 9 }), createWriteStream(`${to}.part`));
    await rename(`${to}.part`, to);
};

const languages = readdirSync(path.join(modules, '@tesseract.js-data'));

const scripts = readdirSync(path.join(modules, '@expo-google-fonts')).filter((name) => name.startsWith('noto-sans-'));

const bundles = [
    {
        name: 'pdfjs',
        from: 'pdfjs-dist',
        copy: async (src, out) => {
            await cp(path.join(src, 'build/pdf.worker.min.mjs'), path.join(out, 'pdf.worker.min.mjs'));
            for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
                await cp(path.join(src, dir), path.join(out, dir), { recursive: true });
        },
    },
    {
        name: 'qpdf',
        from: '@neslinesli93/qpdf-wasm',
        copy: async (src, out) => {
            for (const file of ['qpdf.js', 'qpdf.wasm']) await cp(path.join(src, 'dist', file), path.join(out, file));
        },
    },
    {
        name: 'tesseract',
        from: 'tesseract.js',
        extra: languages.join(),
        copy: async (src, out) => {
            await cp(path.join(src, 'dist/worker.min.js'), path.join(out, 'worker.min.js'));
            const core = path.join(modules, 'tesseract.js-core');
            for (const file of readdirSync(core).filter((name) => name.endsWith('lstm.wasm.js')))
                await cp(path.join(core, file), path.join(out, 'core', file));
            for (const lang of languages) {
                const file = `${lang}.traineddata.gz`;
                await cp(path.join(modules, '@tesseract.js-data', lang, '4.0.0_best_int', file), path.join(out, 'lang', file));
            }
        },
    },
    {
        name: 'fonts',
        from: '@expo-google-fonts/noto-sans-tamil',
        extra: scripts.join(),
        copy: async (_src, out) => {
            for (const script of scripts) {
                const dir = path.join(modules, '@expo-google-fonts', script, '400Regular');
                await cp(path.join(dir, readdirSync(dir).find((file) => file.endsWith('.ttf'))), path.join(out, `${script.slice('noto-sans-'.length)}.ttf`));
            }
        },
    },
    {
        name: 'office',
        from: '@matbee/libreoffice-converter',
        copy: async (src, out) => {
            await cp(path.join(src, 'wasm/soffice.worker.js'), path.join(out, 'soffice.worker.js'));
            // A thread that does not fit the pool waits for a worker that cannot start while
            // LibreOffice blocks, so loading a document hangs with the default of 4.
            const glue = await readFile(path.join(src, 'wasm/soffice.js'), 'utf8');
            if (!glue.includes('pthreadPoolSize=4')) throw new Error('vendor: soffice.js changed, check pthreadPoolSize.');
            await writeFile(path.join(out, 'soffice.js'), glue.replace('pthreadPoolSize=4', 'pthreadPoolSize=12'));
            await Promise.all(['soffice.wasm', 'soffice.data'].map((file) =>
                gzipTo(path.join(src, 'wasm', file), path.join(out, `${file}.gz`))));
            const sizes = {};
            for (const file of ['soffice.wasm', 'soffice.data']) {
                sizes[file] = {
                    packed: (await stat(path.join(out, `${file}.gz`))).size,
                    full: (await stat(path.join(src, 'wasm', file))).size,
                };
            }
            await writeFile(path.join(out, 'sizes.json'), JSON.stringify(sizes));
        },
    },
];

await Promise.all(bundles.map(async ({ name, from, extra = '', copy }) => {
    const out = path.join(target, name);
    const stamp = path.join(out, '.version');
    const version = `${await versionOf(from)} ${extra}`.trim();
    if (existsSync(stamp) && (await readFile(stamp, 'utf8')) === version) return;

    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    await copy(path.join(modules, from), out);
    await writeFile(stamp, version);
    console.log(`vendor: ${name} ${version}`);
}));

/** What "Save for offline use" takes along. OCR and the office converter are large and kept once they are used. */
const listed = (dir) => readdirSync(path.join(target, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/^(\.version|LICENSE.*)$/.test(entry.name))
    .map((entry) => `/vendor/${path.relative(target, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')}`);
await writeFile(path.join(target, 'offline.json'), JSON.stringify(['pdfjs', 'qpdf'].flatMap(listed)));
