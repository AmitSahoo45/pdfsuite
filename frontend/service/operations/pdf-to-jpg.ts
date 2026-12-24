import {
    PDFArray, PDFDocument, PDFName, PDFNumber, PDFObjectCopier, PDFRawStream, PDFStream, concatTransformationMatrix, decodePDFRawStream, drawObject,
    type PDFDict, type PDFObject, type PDFRef,
} from 'pdf-lib';

import { MAX_CANVAS_PIXELS, encodeCanvas, get2d, releaseCanvas, type AnyCanvas, type ImageFormat } from '@/lib/canvas';
import { isConnectionProblem } from '@/lib/connection';
import { count } from '@/lib/format';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { openPdfjs, renderPdfjsPage } from '@/lib/pdfjs';
import { savePdf } from '@/lib/savePdf';
import { isAbortError, throwIfAborted } from '@/service/processing';
import type { Operation, OperationOutput } from '@/types/operation';

import { baseNameOf, eachFile, pagesFromRange, readBytes } from './shared';
import { type PdfToImageOptions } from './options';

export { DEFAULT_PDF_TO_IMAGE_OPTIONS, type PdfToImageOptions } from './options';

const MIME: Record<PdfToImageOptions['format'], ImageFormat> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const N = PDFName.of;

const isBlank = (canvas: AnyCanvas): boolean => {
    const { data } = get2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
    for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha] > 0) return false;
    return true;
};

const MASKS = ['SMask', 'Mask'];

/** pdf.js can read every kind of picture, so it draws this one on a page of exactly its size. Null when nothing shows. */
const drawPicture = async (doc: PDFDocument, picture: PDFRef, width: number, height: number, masked = true): Promise<Uint8Array | null> => {
    const sheet = await PDFDocument.create();
    const page = sheet.addPage([width, height]);
    const copy = PDFObjectCopier.for(doc.context, sheet.context).copy(picture);
    if (!masked) for (const key of MASKS) sheet.context.lookup(copy, PDFStream).dict.delete(N(key));
    page.node.setXObject(N('Picture'), copy);
    page.pushOperators(concatTransformationMatrix(width, 0, 0, height, 0, 0), drawObject('Picture'));
    const view = await openPdfjs(await savePdf(sheet));
    try {
        const { canvas } = await renderPdfjsPage(await view.getPage(1), { scale: 1, background: 'transparent' });
        const png = isBlank(canvas) ? null : await encodeCanvas(canvas, 'image/png');
        releaseCanvas(canvas);
        return png;
    } finally {
        await view.destroy();
    }
};

/**
 * True when other programs can open a JPEG: it begins right, and brings a size and picture data. A size of zero or one
 * without data is an error, because pdf.js would paint a plain area without a word. False leaves the rest to pdf.js.
 */
const isJpeg = (data: Uint8Array): boolean => {
    const start = data.findIndex((byte, at) => byte === 0xff && data[at + 1] === 0xd8);
    if (start < 0) return false;
    const twoBytes = (at: number) => (data[at] * 256) + data[at + 1];
    let shortSide: number | null = null;
    for (let at = start + 2; at + 4 <= data.length;) {
        const mark = data[at] === 0xff ? data[at + 1] : 0;
        // Filling bytes, and marks that stand alone.
        if (mark < 0xc0 || mark === 0xff || (mark >= 0xd0 && mark <= 0xd9)) {
            at += 1;
            continue;
        }
        const next = at + 2 + twoBytes(at + 2);
        if (mark === 0xda && shortSide && next < data.length) return start === 0;
        // C4, C8 and CC lie between the marks for the size, but mean something else.
        if (mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) shortSide = Math.min(twoBytes(at + 5), twoBytes(at + 7)) || 0;
        at = next;
    }
    if (shortSide !== null) throw new Error('This picture is damaged.');
    return false;
};

/** True when a JPEG 2000 file holds the beginning of its picture data, bare or in a box. */
const isJpeg2000 = (data: Uint8Array): boolean => {
    const begin = String.fromCharCode(...data.subarray(0, 6));
    return (begin === '\0\0\0\x0cjP' || begin.startsWith('\xff\x4f'))
        && data.some((byte, at) => byte === 0xff && data[at + 1] === 0x4f && data[at + 2] === 0xff && data[at + 3] === 0x51);
};

const FORMATS: Record<string, [type: string, mimeType: string, isWhole: (data: Uint8Array) => boolean]> = {
    '/DCTDecode': ['jpg', 'image/jpeg', isJpeg],
    '/JPXDecode': ['jp2', 'image/jp2', isJpeg2000],
};
const UNPACKED = new Set(['/FlateDecode', '/LZWDecode', '/ASCII85Decode', '/ASCIIHexDecode', '/RunLengthDecode']);

const numberOf = (dict: PDFDict, key: string): number => {
    const value = dict.lookup(N(key));
    return value instanceof PDFNumber ? value.asNumber() : 0;
};

/** How many values a pixel has, or 1 when the file does not say. */
const valuesPerPixel = (space: PDFObject | undefined): number => {
    const [kind, source] = space instanceof PDFArray ? [space.lookup(0), space.lookup(1)] : [space];
    if (source instanceof PDFStream) return numberOf(source.dict, 'N') || 1;
    if (kind === N('DeviceN') && source instanceof PDFArray) return source.size();
    return kind === N('DeviceCMYK') ? 4 : [N('DeviceRGB'), N('CalRGB'), N('Lab')].some((name) => name === kind) ? 3 : 1;
};

/**
 * pdf.js paints the missing part of a damaged picture black, without a word. So the data is unpacked here as well,
 * as far as the picture needs it: some programs leave out the end mark behind it. One missing line, or 5 % of them, do no harm.
 */
const isComplete = (picture: PDFRawStream, filters: string[], width: number, height: number): boolean => {
    if (!filters.every((name) => UNPACKED.has(name))) return true;
    const line = Math.ceil((width * valuesPerPixel(picture.dict.lookup(N('ColorSpace'))) * (numberOf(picture.dict, 'BitsPerComponent') || 1)) / 8);
    const needed = line * Math.max(1, height - Math.max(1, Math.floor(height / 20)));
    return decodePDFRawStream(picture).getBytes(needed).length === needed;
};

/** JPEG and JPEG 2000 pictures come out byte for byte, all others as PNG. */
const extractPictures = async (bytes: Uint8Array, base: string, onPicture: (done: number, total: number) => void): Promise<{ outputs: OperationOutput[]; tooLarge: number; damaged: number }> => {
    const doc = await loadUnprotectedPdf(bytes);
    const images = doc.context.enumerateIndirectObjects().filter((entry): entry is [PDFRef, PDFRawStream] => entry[1] instanceof PDFRawStream && entry[1].dict.lookup(N('Subtype')) === N('Image'));
    // Masks say which parts of another picture are see-through. They are not pictures of their own.
    const masks = new Set(images.flatMap(([, { dict }]) => MASKS.map((key) => dict.get(N(key)))));
    const pictures = images.filter(([ref, { dict }]) => !masks.has(ref) && dict.lookup(N('ImageMask'))?.toString() !== 'true');
    const outputs: OperationOutput[] = [];
    let tooLarge = 0;
    let damaged = 0;
    const takeOut = async (ref: PDFRef, picture: PDFRawStream) => {
        const { dict, contents } = picture;
        if (contents.length === 0) throw new Error('This picture has no data.');
        const add = (type: string, mimeType: string, data: Uint8Array) => outputs.push({ filename: `${base}-picture-${outputs.length + 1}.${type}`, mimeType, bytes: data });
        const filter = dict.lookup(N('Filter'));
        const all = (filter instanceof PDFArray ? filter.asArray().map((name) => doc.context.lookup(name)) : [filter]).filter(Boolean);
        // The file is not locked, so a Crypt filter changes nothing.
        const filters = all.filter((name) => name !== N('Crypt'));
        const format = FORMATS[String(filters[filters.length - 1])];
        if (format) {
            const [type, mimeType, isWhole] = format;
            const outer = doc.context.obj({ Filter: filters.slice(0, -1) as PDFName[] }) as PDFDict;
            const data = decodePDFRawStream(PDFRawStream.of(outer, contents)).decode().slice();
            if (isWhole(data)) {
                add(type, mimeType, data);
                return;
            }
            // Other programs could not open these bytes, but maybe pdf.js finds the picture in them.
        }
        const [width, height] = [numberOf(dict, 'Width'), numberOf(dict, 'Height')];
        // Reading 50.4 lines would never end.
        if (![width, height].every((size) => Number.isInteger(size) && size >= 1)) throw new Error('This picture has no size.');
        if (width * height > MAX_CANVAS_PIXELS) {
            tooLarge += 1;
            return;
        }
        if (!isComplete(picture, all.map(String), width, height)) throw new Error('This picture is damaged.');
        const drawn = await drawPicture(doc, ref, width, height);
        if (drawn) {
            add('png', 'image/png', drawn);
            return;
        }
        // pdf.js says nothing about a picture that it cannot read, and leaves its place empty. One that shows without its
        // mask is fine, and only see-through everywhere.
        if (!MASKS.some((key) => dict.has(N(key))) || !(await drawPicture(doc, ref, width, height, false))) throw new Error('This picture is damaged.');
    };
    for (const [index, [ref, picture]] of pictures.entries()) {
        onPicture(index, pictures.length);
        try {
            await takeOut(ref, picture);
        } catch (error) {
            // One bad picture must not lose the others. Cancelling and a lost connection say nothing about the picture.
            if (isAbortError(error) || isConnectionProblem(error)) throw error;
            damaged += 1;
        }
    }
    return { outputs, tooLarge, damaged };
};

export const run: Operation<PdfToImageOptions> = async (files, options, context) => {
    const notes: string[] = [];
    const result = await eachFile(files, context, 'Converting', async (file, _index, report) => {
        const bytes = await readBytes(file);
        const base = baseNameOf(file.name);
        if (options.mode === 'pictures') {
            const { outputs, tooLarge, damaged } = await extractPictures(bytes, base, (done, total) => {
                throwIfAborted(context.signal);
                report(done / total, `Taking out picture ${done + 1} of ${total}`);
            });
            if (outputs.length === 0) throw new Error(`${file.name} has no pictures ${tooLarge > 0 ? 'small enough to take out' : damaged > 0 ? 'that can be read' : 'to take out'}. Save its pages as images instead.`);
            if (tooLarge > 0) notes.push(`${file.name}: ${count(tooLarge, 'picture was', 'pictures were')} too large to take out. Save the pages as images to get ${tooLarge === 1 ? 'it' : 'them'}.`);
            if (damaged > 0) notes.push(`${file.name}: ${damaged === 1 ? '1 picture could not be read and was left out. It' : `${damaged} pictures could not be read and were left out. They`} may be damaged.`);
            return outputs;
        }

        const doc = await openPdfjs(bytes);
        try {
            const chosen = pagesFromRange(options.ranges, doc.numPages);
            const digits = String(doc.numPages).length;
            const outputs: OperationOutput[] = [];
            for (let index = 0; index < chosen.length; index += 1) {
                throwIfAborted(context.signal);
                report(index / chosen.length, `Drawing page ${chosen[index] + 1} of ${file.name}`);
                const page = await doc.getPage(chosen[index] + 1);
                const background = options.transparent && options.format !== 'jpg' ? 'transparent' : undefined;
                const { canvas } = await renderPdfjsPage(page, { scale: options.dpi / 72, background });
                outputs.push({
                    filename: `${base}-${String(chosen[index] + 1).padStart(digits, '0')}.${options.format}`,
                    mimeType: MIME[options.format],
                    bytes: await encodeCanvas(canvas, MIME[options.format], options.format === 'png' ? undefined : options.quality),
                });
                releaseCanvas(canvas);
                page.cleanup();
            }
            return outputs;
        } finally {
            await doc.destroy();
        }
    });
    return { ...result, warnings: [...result.warnings, ...notes] };
};
