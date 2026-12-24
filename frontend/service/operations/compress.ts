import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream } from 'pdf-lib';

import { createCanvas, decodeImage, encodeCanvas, get2d, prepareCanvas, releaseCanvas } from '@/lib/canvas';
import { findImagePlacements } from '@/lib/imagePlacements';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { runQpdf } from '@/lib/qpdf';
import { formatBytes } from '@/lib/format';
import { savePdf } from '@/lib/savePdf';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { eachFile, pdfOutput, readBytes } from './shared';
import { type CompressLevel, type CompressOptions } from './options';

export { DEFAULT_COMPRESS_OPTIONS, type CompressLevel, type CompressOptions } from './options';

interface ImageQuality {
    dpi: number;
    quality: number;
}

const LEVELS: Record<CompressLevel, ImageQuality> = {
    light: { dpi: 220, quality: 0.85 },
    balanced: { dpi: 150, quality: 0.72 },
    strong: { dpi: 100, quality: 0.5 },
};

/** From gentle to harsh, for reaching a size. */
const LADDER: ImageQuality[] = [
    { dpi: 300, quality: 0.88 }, LEVELS.light, { dpi: 180, quality: 0.78 }, LEVELS.balanced,
    { dpi: 120, quality: 0.6 }, LEVELS.strong, { dpi: 84, quality: 0.4 }, { dpi: 72, quality: 0.3 }, { dpi: 60, quality: 0.22 }, { dpi: 48, quality: 0.18 },
];

const name = PDFName.of;

interface Picture {
    ref: PDFRef;
    stream: PDFRawStream;
    width: number;
    height: number;
    channels: 1 | 3;
    encoding: 'jpeg' | 'raw';
    placed: { width: number; height: number };
}

const channelsOf = (doc: PDFDocument, dict: PDFDict): number | null => {
    const space = dict.lookup(name('ColorSpace'));
    if (space === name('DeviceRGB') || space === name('CalRGB')) return 3;
    if (space === name('DeviceGray') || space === name('CalGray')) return 1;
    if (space instanceof PDFArray) {
        const kind = space.lookup(0);
        if (kind === name('CalRGB')) return 3;
        if (kind === name('CalGray')) return 1;
        if (kind === name('ICCBased')) {
            const profile = space.lookup(1);
            const count = profile instanceof PDFRawStream ? profile.dict.lookupMaybe(name('N'), PDFNumber)?.asNumber() : undefined;
            return count ?? null;
        }
    }
    return null;
};

/** Photos we can redraw safely. Masks, CMYK, 1-bit scans and palettes keep their exact pixels. */
const collectPictures = (doc: PDFDocument): Picture[] => {
    const placements = findImagePlacements(doc);
    const pictures: Picture[] = [];
    for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
        if (!(object instanceof PDFRawStream) || object.dict.get(name('Subtype')) !== name('Image')) continue;
        const { dict } = object;
        const placed = placements.get(ref.tag);
        if (!placed || dict.lookup(name('ImageMask'))?.toString() === 'true' || dict.has(name('Mask')) || dict.has(name('Decode'))) continue;
        if (dict.lookupMaybe(name('BitsPerComponent'), PDFNumber)?.asNumber() !== 8) continue;
        const channels = channelsOf(doc, dict);
        if (channels !== 1 && channels !== 3) continue;

        const filter = dict.lookup(name('Filter'));
        const filterName = filter instanceof PDFArray ? (filter.size() === 1 ? filter.lookup(0) : null) : filter;
        const encoding = filterName === name('DCTDecode') ? 'jpeg' : filterName === name('FlateDecode') || !filter ? 'raw' : null;
        const width = dict.lookupMaybe(name('Width'), PDFNumber)?.asNumber() ?? 0;
        const height = dict.lookupMaybe(name('Height'), PDFNumber)?.asNumber() ?? 0;
        if (!encoding || width < 16 || height < 16 || object.contents.length < 4096) continue;
        pictures.push({ ref, stream: object, width, height, channels, encoding, placed });
    }
    return pictures;
};

/** pdf-lib inflates but does not undo PNG predictors. */
export const undoPredictor = (data: Uint8Array, predictor: number, columns: number, channels: number): Uint8Array => {
    if (predictor < 2) return data;
    const stride = columns * channels;
    if (predictor === 2) {
        const out = data.slice();
        for (let row = 0; row + stride <= out.length; row += stride) {
            for (let index = channels; index < stride; index += 1) out[row + index] = (out[row + index] + out[row + index - channels]) & 255;
        }
        return out;
    }
    const rows = Math.floor(data.length / (stride + 1));
    const out = new Uint8Array(rows * stride);
    for (let row = 0; row < rows; row += 1) {
        const type = data[row * (stride + 1)];
        for (let index = 0; index < stride; index += 1) {
            const raw = data[(row * (stride + 1)) + 1 + index];
            const left = index >= channels ? out[(row * stride) + index - channels] : 0;
            const up = row > 0 ? out[((row - 1) * stride) + index] : 0;
            const corner = row > 0 && index >= channels ? out[((row - 1) * stride) + index - channels] : 0;
            let guess = 0;
            if (type === 1) guess = left;
            else if (type === 2) guess = up;
            else if (type === 3) guess = (left + up) >> 1;
            else if (type === 4) {
                const estimate = left + up - corner;
                const a = Math.abs(estimate - left);
                const b = Math.abs(estimate - up);
                const c = Math.abs(estimate - corner);
                guess = a <= b && a <= c ? left : b <= c ? up : corner;
            }
            out[(row * stride) + index] = (raw + guess) & 255;
        }
    }
    return out;
};

const drawable = async (picture: Picture): Promise<{ source: CanvasImageSource; close: () => void }> => {
    if (picture.encoding === 'jpeg') return decodeImage(picture.stream.contents, 'image/jpeg');

    const { dict } = picture.stream;
    let parms = dict.lookup(name('DecodeParms'));
    if (parms instanceof PDFArray) parms = parms.lookup(0);
    const number = (key: string, fallback: number) => (parms instanceof PDFDict ? parms.lookupMaybe(name(key), PDFNumber)?.asNumber() ?? fallback : fallback);
    const inflated = dict.has(name('Filter')) ? decodePDFRawStream(picture.stream).decode() : picture.stream.contents;
    const pixels = undoPredictor(inflated, number('Predictor', 1), number('Columns', picture.width), picture.channels);
    if (pixels.length < picture.width * picture.height * picture.channels) throw new Error('Incomplete image');

    const canvas = createCanvas(picture.width, picture.height);
    const context = get2d(canvas);
    const image = context.createImageData(picture.width, picture.height);
    for (let from = 0, to = 0; to < image.data.length; from += picture.channels, to += 4) {
        image.data[to] = pixels[from];
        image.data[to + 1] = pixels[from + (picture.channels === 3 ? 1 : 0)];
        image.data[to + 2] = pixels[from + (picture.channels === 3 ? 2 : 0)];
        image.data[to + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return { source: canvas as unknown as CanvasImageSource, close: () => releaseCanvas(canvas) };
};

const shrinkPicture = async (doc: PDFDocument, picture: Picture, { dpi, quality }: ImageQuality): Promise<boolean> => {
    const scale = Math.min(1, Math.max(
        ((picture.placed.width / 72) * dpi) / picture.width,
        ((picture.placed.height / 72) * dpi) / picture.height,
    ));
    const width = Math.max(1, Math.round(picture.width * scale));
    const height = Math.max(1, Math.round(picture.height * scale));

    const image = await drawable(picture);
    const canvas = createCanvas(width, height);
    try {
        const context = get2d(canvas);
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.drawImage(image.source, 0, 0, width, height);
        const jpeg = await encodeCanvas(canvas, 'image/jpeg', quality);
        if (jpeg.length >= picture.stream.contents.length * 0.95) return false;

        const dict = picture.stream.dict.clone(doc.context);
        dict.set(name('Filter'), name('DCTDecode'));
        dict.set(name('Width'), PDFNumber.of(width));
        dict.set(name('Height'), PDFNumber.of(height));
        // Canvas always writes three channels, already in sRGB.
        dict.set(name('ColorSpace'), name('DeviceRGB'));
        dict.set(name('Length'), PDFNumber.of(jpeg.length));
        dict.delete(name('DecodeParms'));
        doc.context.assign(picture.ref, PDFRawStream.of(dict, jpeg));
        return true;
    } finally {
        image.close();
        releaseCanvas(canvas);
    }
};

/** Page thumbnails and private editor data that no viewer needs. */
const dropExtras = (doc: PDFDocument) => {
    for (const page of doc.getPages()) {
        page.node.delete(name('Thumb'));
        page.node.delete(name('PieceInfo'));
    }
    doc.catalog.delete(name('PieceInfo'));
};

const squeeze = async (bytes: Uint8Array): Promise<Uint8Array> => {
    const { output } = await runQpdf(bytes, [
        '--object-streams=generate', '--compress-streams=y', '--recompress-flate', '--compression-level=9',
        '--remove-unreferenced-resources=yes', 'input.pdf', 'output.pdf',
    ]);
    return output && output.length < bytes.length ? output : bytes;
};

export const compressBytes = async (
    source: Uint8Array,
    settings: ImageQuality,
    signal?: AbortSignal,
    report?: (fraction: number) => void,
): Promise<Uint8Array> => {
    await prepareCanvas();
    const doc = await loadUnprotectedPdf(source);
    const pictures = collectPictures(doc);
    for (let index = 0; index < pictures.length; index += 1) {
        throwIfAborted(signal);
        report?.((index / pictures.length) * 0.9);
        // One picture that will not decode stays as it is.
        await shrinkPicture(doc, pictures[index], settings).catch(() => false);
    }
    dropExtras(doc);
    const saved = await savePdf(doc, { useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
    return squeeze(saved);
};

export const run: Operation<CompressOptions> = async (files, options, context) => {
    let before = 0;
    let after = 0;
    const notes: string[] = [];

    const result = await eachFile(files, context, 'Compressing', async (file, _index, report) => {
        const source = await readBytes(file);
        let best: Uint8Array;
        if (options.targetKilobytes) {
            const target = options.targetKilobytes * 1024;
            best = source;
            // Halves the ladder with each try: gentler after one that fits, harsher after one that does not.
            let [gentle, harsh] = [0, source.length > target ? LADDER.length - 1 : -1];
            for (let attempt = 1; gentle <= harsh; attempt += 1) {
                const step = Math.floor((gentle + harsh) / 2);
                report((attempt - 1) / 4, `Compressing ${file.name}, try ${attempt}`);
                const smaller = await compressBytes(source, LADDER[step], context.signal);
                const fits = smaller.length <= target;
                if (fits || smaller.length < best.length) best = smaller;
                if (fits) harsh = step - 1;
                else gentle = step + 1;
            }
            if (best.length > target)
                notes.push(`${file.name} cannot go below ${formatBytes(best.length)} without losing text. What is left is mostly fonts and drawings.`);
        } else {
            best = await compressBytes(source, LEVELS[options.level], context.signal, report);
            if (best.length >= source.length) {
                best = source;
                notes.push(`${file.name} is already as small as it gets at this level.`);
            }
        }
        before += source.length;
        after += best.length;
        return pdfOutput(file.name, 'compressed', best);
    });

    return {
        ...result,
        warnings: [...result.warnings, ...notes],
        facts: [
            { label: 'Before', value: formatBytes(before) },
            { label: 'After', value: formatBytes(after) },
            { label: 'Saved', value: `${Math.max(0, Math.round((1 - (after / before)) * 100))}%` },
        ],
    };
};
