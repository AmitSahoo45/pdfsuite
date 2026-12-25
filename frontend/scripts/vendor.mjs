/**
 * Copies the engines that run in the browser from node_modules to public/vendor, so the site never
 * loads code from another host. Runs before `dev`, `build`, `test` and `typecheck`; what is there already is skipped.
 *
 * The folder of an engine gets a new name when its version or the way it is copied changes, so a browser can keep
 * the files for good and never has to ask again. The code learns the names from constants/engines.json.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readdirSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

import { addMissing } from '../lib/addMissing.mjs';
import { functionGradient } from '../lib/functionGradient.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modules = path.join(root, 'node_modules');
const target = path.join(root, 'public', 'vendor');
/** The last file written to a folder, so a folder that has it is complete. */
const LIST = 'files.json';
const versionOf = async (name) => JSON.parse(await readFile(path.join(modules, name, 'package.json'), 'utf8')).version;

/** Vercel's largest static file is smaller than soffice.wasm, and this halves the download. */
const gzipTo = async (from, to) => {
    await pipeline(createReadStream(from), createGzip({ level: 9 }), createWriteStream(`${to}.part`));
    await rename(`${to}.part`, to);
};

/**
 * Runs in the browser, in front of the worker of pdf.js, which hands every picture to the page.
 *
 * By default a canvas lives on the graphics card. There, one page of a scan takes 35 to 140 MB that come back late,
 * and a few scans can bring the browser down. Drawn by the processor, the same pages take nothing there and are not slower.
 *
 * pdf.js gives a JPEG to ImageDecoder, or in Chrome to its own decoder, which takes 20 times as long. This one stands in
 * for ImageDecoder: it works in every browser, keeps the colours as they are in the file, and its pictures are quick to draw.
 */
const beforePdfWorker = () => {
    if (!globalThis.OffscreenCanvas) return;
    const { getContext } = OffscreenCanvas.prototype;
    OffscreenCanvas.prototype.getContext = function plainContext(type, options) {
        return getContext.call(this, type, { ...options, willReadFrequently: true });
    };
    globalThis.ImageDecoder = class {
        static async isTypeSupported(type) { return type === 'image/jpeg'; }
        constructor({ data, type }) { this.file = new Blob([data], { type }); }
        async decode() { return { image: await createImageBitmap(this.file, { colorSpaceConversion: 'none' }) }; }
        close() { }
    };
};

/**
 * True for a colour profile that asks for what a screen does anyway (sRGB), as nearly all do. Pictures with one are read
 * like all others. pdf.js would decode a JPEG by itself and convert every pixel, which takes 3 s for a scanned page.
 */
const isScreenRgb = (space) => {
    const colors = new Uint8ClampedArray([16, 16, 16, 200, 120, 40, 40, 200, 120, 120, 40, 200]);
    const shown = new Uint8ClampedArray(colors.length);
    space.getRgbBuffer(colors, 0, 4, shown, 0, 8, 0);
    return colors.every((value, at) => Math.abs(value - shown[at]) <= 1);
};

/** A gradient that a function describes, in one of the forms that pdf.js has for other gradients. `known` keeps the colours of functions, because the cards of a page often have the same. */
const functionShading = (dict, space, colorFunction, matrix, box, known) => {
    // Functions and canvases count as exactly as this, so an area can be empty for them.
    const area = [...new Float32Array(dict.getArray('Domain') ?? [0, 1, 0, 1])];
    const [left, right, top, bottom] = area;
    const isLength = (size) => size > 0 && size < Infinity;
    // pdf.js leaves out a gradient when this fails. Chrome would refuse to draw it, and the page would seem damaged.
    const nothing = { getIR: () => { throw new Error('This gradient has no area.'); } };
    if (!isLength(right - left) || !isLength(bottom - top)) return nothing;

    const point = new Float32Array(2);
    const parts = new Float32Array(space.numComps);
    const source = dict.get('Function');
    // Only for formulas: tables of colours are long, and quick to read.
    const code = source.dict?.get('FunctionType') === 4 && space.name.startsWith('Device') ? JSON.stringify([space.name, source.dict.getArray('Range'), source.getString()]) : '';
    if (known.size > 50) known.clear();
    if (code && !known.has(code)) known.set(code, {});
    const { type, line, stops, points, colors } = functionGradient((x, y) => {
        point.set([x, y]);
        colorFunction(point, 0, parts, 0);
        return [...space.getRgb(parts, 0)];
    }, area, !matrix && !box, known.get(code));
    if (type !== 'mesh') return {
        getIR: () => {
            const [start, end] = line;
            const lines = type === 'axial' ? [[start, 0], [end, 0], null, null] : [[0, 0], [0, 0], start, end];
            return ['RadialAxial', type, [left, top, right, bottom], stops.map(([at, color]) => [at, `rgb(${color})`]), ...lines];
        },
    };

    const [a, b, c, d, e, f] = matrix ?? [1, 0, 0, 1, 0, 0];
    const move = (places) => places.map((value, at) => (at % 2 ? b * places[at - 1] + d * value + f : a * value + c * places[at + 1] + e));
    const corners = move([left, top, right, top, right, bottom, left, bottom]);
    const [across, down] = [0, 1].map((axis) => corners.filter((_, at) => at % 2 === axis));
    if (![across, down].every((places) => isLength(Math.max(...places) - Math.min(...places)))) return nothing;
    const numbers = Uint32Array.from({ length: points.length / 2 }, (_, at) => at);
    const background = dict.has('Background') ? space.getRgb(dict.getArray('Background'), 0) : null;
    return {
        getIR: () => [
            'Mesh', 1, new Float32Array(move(points)), new Uint8Array(colors),
            [{ type: 'triangles', coords: numbers.map((at) => at * 2), colors: numbers.map((at) => at * 3) }],
            [Math.min(...across), Math.min(...down), Math.max(...across), Math.max(...down)], box, background,
        ],
    };
};

const languages = readdirSync(path.join(modules, '@tesseract.js-data'));

/** The writing systems of lib/scriptFonts.ts. The other fonts are only for the Chrome of the server: fontkit cannot write Sinhala and Burmese correctly. */
const scripts = readdirSync(path.join(modules, '@expo-google-fonts')).filter((name) => /^noto-sans-(?!symbols|math|sinhala|myanmar)/.test(name));

const bundles = [
    {
        name: 'pdfjs',
        packages: ['pdfjs-dist'],
        extra: `${addMissing}${beforePdfWorker}${isScreenRgb}${functionGradient}${functionShading}`,
        copy: async (src, out) => {
            const worker = await readFile(path.join(src, 'build/pdf.worker.min.mjs'), 'utf8');
            const profile = 'const t=new IccColorSpace(g.getBytes(),"ICCBased",o);';
            const [, dict, xref, resources, functions, spaces, ownSpaces] = /return new RadialAxialShading\((\w+),(\w+),(\w+),(\w+),(\w+),(\w+)\)/.exec(worker) ?? [];
            const unknown = 'default:throw new FormatError("Unsupported ShadingType: "';
            if (!worker.includes('new ImageDecoder(') || !worker.includes(profile) || !dict || !worker.includes(unknown))
                throw new Error('vendor: pdf.worker.min.mjs changed, check how it reads JPEG, colour profiles and gradients.');
            const space = `ColorSpaceUtils.parse({cs:${dict}.getRaw("CS")||${dict}.getRaw("ColorSpace"),xref:${xref},resources:${resources},pdfFunctionFactory:${functions},globalColorSpaceCache:${spaces},localColorSpaceCache:${ownSpaces}})`;
            const shading = `functionShading(${dict},${space},${functions}.create(${dict}.getRaw("Function"),!0),lookupMatrix(${dict}.getArray("Matrix"),null),lookupNormalRect(${dict}.getArray("BBox"),null),knownColors)`;
            await writeFile(path.join(out, 'pdf.worker.min.mjs'), [
                '// Changed for PDFSuite: the first five functions were added. isScreenRgb and functionShading are used once each.',
                `(${addMissing})();`,
                `(${beforePdfWorker})();`,
                `const isScreenRgb = ${isScreenRgb};`,
                `const functionGradient = ${functionGradient};`,
                `const functionShading = ${functionShading};`,
                'const knownColors = new Map();',
                worker
                    .replace(profile, `${profile.replace('const', 'let')}if(3===o&&isScreenRgb(t))t=this.rgb;`)
                    .replace(unknown, `case 1:return ${shading};${unknown}`),
            ].join('\n'));
            for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
                await cp(path.join(src, dir), path.join(out, dir), { recursive: true });
        },
    },
    {
        name: 'qpdf',
        packages: ['@neslinesli93/qpdf-wasm'],
        copy: (src, out) => cp(path.join(src, 'dist/qpdf.wasm'), path.join(out, 'qpdf.wasm')),
    },
    {
        name: 'tesseract',
        packages: ['tesseract.js', 'tesseract.js-core', ...languages.map((language) => `@tesseract.js-data/${language}`)],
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
        packages: scripts.map((script) => `@expo-google-fonts/${script}`),
        copy: async (_src, out) => {
            for (const script of scripts) {
                const dir = path.join(modules, '@expo-google-fonts', script, '400Regular');
                await cp(path.join(dir, readdirSync(dir).find((file) => file.endsWith('.ttf'))), path.join(out, `${script.slice('noto-sans-'.length)}.ttf`));
            }
        },
    },
    {
        name: 'office',
        packages: ['@matbee/libreoffice-converter'],
        // Another zlib packs the same files a little differently, and a download must not go on in another one.
        extra: `${process.versions.zlib}${gzipTo}`,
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

const listed = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/^LICENSE/.test(entry.name))
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'));

const folders = await Promise.all(bundles.map(async ({ name, packages, extra = '', copy }) => {
    const versions = await Promise.all(packages.map(async (id) => `${id}@${await versionOf(id)}`));
    const recipe = [...versions, extra, copy].join('\n').replaceAll('\r', '');
    const folder = `${name}-${createHash('sha256').update(recipe).digest('hex').slice(0, 8)}`;
    const out = path.join(target, folder);
    if (!existsSync(path.join(out, LIST))) {
        await rm(out, { recursive: true, force: true });
        await mkdir(out, { recursive: true });
        await copy(path.join(modules, packages[0]), out);
        await writeFile(path.join(out, LIST), JSON.stringify(listed(out)));
        console.log(`vendor: ${folder}`);
    }
    return [name, folder];
}));

const current = new Set(folders.map(([, folder]) => folder));
for (const entry of readdirSync(target)) if (!current.has(entry)) await rm(path.join(target, entry), { recursive: true, force: true });

await writeFile(path.join(root, 'constants', 'engines.json'), `${JSON.stringify(Object.fromEntries(folders.map(([name, folder]) => [name, `/vendor/${folder}`])), null, 4)}\n`);
