import {
    decodePDFRawStream,
    PDFArray,
    PDFDocument,
    PDFName,
    PDFRawStream,
} from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { prepareImageFileForPdf } from '@/lib/imagePrepare';
import {
    convertImageFilesToPdf,
    convertImageSourcesToPdf,
    convertPreparedImagesToPdf,
    type ImageToPdfSource,
} from '@/service/imageToPdfService';
import { ProcessingAbortError } from '@/service/processing';
import {
    DEFAULT_IMAGE_TO_PDF_OPTIONS,
    PAGE_SIZE_PT,
    PX_TO_PT,
    type ImageFileMeta,
    type ImageToPdfOptions,
    type PreparedPdfPage,
} from '@/types/imageToPdf';
import type { ToolProcessingProgress } from '@/types/toolProcessing';

// 40 x 20 RGBA PNG.
const PNG_40X20_B64 =
    'iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAALElEQVR42u3OMQEAMAgDsDLlOAcRezgSBalJOoe9HCcoKCgoKCgoKCgo+GMB164Bpw99VF0AAAAASUVORK5CYII=';

// 20 x 40 baseline JPEG (stored size; no EXIF).
const JPG_20X40_B64 =
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAoABQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKK/og/CQooooAKKKKACiiigAooooAKKKKAP//Z';

const decodeBase64 = (value: string): Uint8Array => Uint8Array.from(Buffer.from(value, 'base64'));

const PNG_40X20 = decodeBase64(PNG_40X20_B64);
const JPG_20X40 = decodeBase64(JPG_20X40_B64);

/** Inserts an APP1/EXIF segment carrying `orientation` right after the JPEG SOI marker. */
const withExifOrientation = (jpeg: Uint8Array, orientation: number): Uint8Array => {
    const tiff = new Uint8Array(26);
    const view = new DataView(tiff.buffer);
    view.setUint16(0, 0x4949, false);
    view.setUint16(2, 0x002a, true);
    view.setUint32(4, 8, true);
    view.setUint16(8, 1, true);
    view.setUint16(10, 0x0112, true);
    view.setUint16(12, 3, true);
    view.setUint32(14, 1, true);
    view.setUint16(18, orientation, true);
    view.setUint32(22, 0, true);

    const app1Length = 2 + 6 + tiff.length;
    const app1 = new Uint8Array(2 + app1Length);
    new DataView(app1.buffer).setUint16(0, 0xffe1, false);
    new DataView(app1.buffer).setUint16(2, app1Length, false);
    app1.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
    app1.set(tiff, 10);

    const out = new Uint8Array(jpeg.length + app1.length);
    out.set(jpeg.subarray(0, 2), 0);
    out.set(app1, 2);
    out.set(jpeg.subarray(2), 2 + app1.length);
    return out;
};

const pngPage = (extra: Partial<PreparedPdfPage> = {}): PreparedPdfPage => ({ format: 'png', bytes: PNG_40X20, ...extra });
const jpgPage = (extra: Partial<PreparedPdfPage> = {}): PreparedPdfPage => ({ format: 'jpeg', bytes: JPG_20X40, ...extra });

const source = (name: string, pages: PreparedPdfPage[], rotation = 0): ImageToPdfSource => ({
    name,
    rotation,
    prepare: async () => ({
        pages: (async function* () {
            yield* pages;
        })(),
    }),
});

const imageMeta = (name: string, bytes: Uint8Array, type: string, rotation = 0): ImageFileMeta => ({
    id: name,
    file: new File([bytes as Uint8Array<ArrayBuffer>], name, { type }),
    name,
    size: bytes.length,
    pages: 1,
    rotation,
    previewImageUrl: 'blob:test',
    width: 1,
    height: 1,
    mimeType: type,
});

const round2 = (value: number): number => Math.round(value * 100) / 100;
const pageSizes = (doc: PDFDocument) => doc.getPages().map((page) => [round2(page.getWidth()), round2(page.getHeight())]);

const FIT = DEFAULT_IMAGE_TO_PDF_OPTIONS;
const A4_AUTO_SMALL: ImageToPdfOptions = { ...FIT, pageSize: 'a4', orientation: 'auto', margin: 'small' };

const imageStreams = (doc: PDFDocument): PDFRawStream[] =>
    doc.context.enumerateIndirectObjects()
        .map(([, object]) => object)
        .filter((object): object is PDFRawStream =>
            object instanceof PDFRawStream
            && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));

const pageContent = (doc: PDFDocument, index: number): string => {
    const contents = doc.getPage(index).node.Contents();
    const streams = contents instanceof PDFArray
        ? contents.asArray().map((ref) => doc.context.lookup(ref))
        : [contents];
    return streams
        .map((stream) => Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString('latin1'))
        .join('\n');
};

const drawMatrix = (doc: PDFDocument, index: number): number[] => {
    const match = /(\S+) (\S+) (\S+) (\S+) (\S+) (\S+) cm\s+\S+ Do/.exec(pageContent(doc, index));
    expect(match).not.toBeNull();
    return match!.slice(1, 7).map(Number);
};

describe('imageToPdfService', () => {
    it('uses Fit / no margin by default: page is the image size in points', async () => {
        const result = await convertPreparedImagesToPdf({
            images: [{ name: 'banner.png', rotation: 0, ...pngPage() }],
            options: FIT,
        });

        expect(result.warnings).toEqual([]);
        expect(result.outputs).toHaveLength(1);
        expect(result.outputs[0].filename).toBe('banner.pdf');
        const doc = await PDFDocument.load(result.outputs[0].bytes);
        expect(pageSizes(doc)).toEqual([[round2(40 * PX_TO_PT), round2(20 * PX_TO_PT)]]);
    });

    it('passes JPEGs through losslessly and applies EXIF 6 with the PDF matrix (real file path)', async () => {
        const rotatedJpeg = withExifOrientation(JPG_20X40, 6);
        const file = new File([rotatedJpeg as Uint8Array<ArrayBuffer>], 'portrait.jpg', { type: 'image/jpeg' });

        const prepared = await prepareImageFileForPdf(file);
        const pages: PreparedPdfPage[] = [];
        for await (const page of prepared.pages)
            pages.push(page);
        expect(pages).toHaveLength(1);
        expect(pages[0].format).toBe('jpeg');
        expect(pages[0].orientation).toBe(6);
        expect([pages[0].layoutWidth, pages[0].layoutHeight]).toEqual([40, 20]);
        expect(Buffer.from(pages[0].bytes).equals(Buffer.from(rotatedJpeg))).toBe(true);

        const result = await convertImageFilesToPdf({
            files: [imageMeta('portrait.jpg', rotatedJpeg, 'image/jpeg')],
            options: FIT,
        });
        const doc = await PDFDocument.load(result.outputs[0].bytes);
        // Upright 40 x 20 px -> 30 x 15 pt page.
        expect(pageSizes(doc)).toEqual([[30, 15]]);

        const [stream] = imageStreams(doc);
        expect(stream.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
        expect(Buffer.from(stream.contents).equals(Buffer.from(rotatedJpeg))).toBe(true);

        // Stored 20 x 40 drawn rotated 90 deg clockwise into the 30 x 15 page.
        const matrix = drawMatrix(doc, 0);
        [0, -15, 30, 0, 0, 15].forEach((value, i) => expect(matrix[i]).toBeCloseTo(value, 4));
    });

    it('merges JPEG and PNG files at full size, applying user rotation', async () => {
        const result = await convertImageFilesToPdf({
            files: [
                imageMeta('b.png', PNG_40X20, 'image/png', 90),
                imageMeta('a.jpg', JPG_20X40, 'image/jpeg'),
            ],
            options: FIT,
        });
        expect(result.outputs.map((output) => output.filename)).toEqual(['images_to_pdf.pdf']);
        const doc = await PDFDocument.load(result.outputs[0].bytes);
        expect(pageSizes(doc)).toEqual([[15, 30], [15, 30]]);
        const streams = imageStreams(doc);
        expect(streams.some((stream) => Buffer.from(stream.contents).equals(Buffer.from(JPG_20X40)))).toBe(true);
    });

    it('adds one page per prepared page (multi-page TIFF) and reports progress per image', async () => {
        const progress: ToolProcessingProgress[] = [];
        const result = await convertImageSourcesToPdf({
            sources: [
                source('scan.tiff', [pngPage(), jpgPage(), pngPage({ layoutWidth: 80, layoutHeight: 40 })]),
                source('photo.jpg', [jpgPage()], 270),
            ],
            options: FIT,
            onProgress: (event) => progress.push(event),
        });

        expect(result.warnings).toEqual([]);
        expect(result.outputs).toHaveLength(1);
        const doc = await PDFDocument.load(result.outputs[0].bytes);
        expect(pageSizes(doc)).toEqual([
            [30, 15],
            [15, 30],
            [60, 30], // layout uses the source size, not the (downscaled) embedded size
            [30, 15],
        ]);
        expect(progress.map(({ completed, total, stage, currentFileName }) => [completed, total, stage, currentFileName]))
            .toEqual([
                [0, 2, 'convert', 'scan.tiff'],
                [1, 2, 'convert', 'photo.jpg'],
                [2, 2, 'save', undefined],
            ]);
    });

    it('creates one deduplicated PDF per image when merge is off', async () => {
        const result = await convertImageSourcesToPdf({
            sources: [
                source('photo.tif', [pngPage(), jpgPage()]),
                source('photo.jpg', [jpgPage()], 90),
            ],
            options: { ...A4_AUTO_SMALL, mergeIntoSinglePdf: false },
        });

        expect(result.warnings).toEqual([]);
        expect(result.outputs.map((item) => item.filename)).toEqual(['photo.pdf', 'photo_2.pdf']);
        const first = await PDFDocument.load(result.outputs[0].bytes);
        const second = await PDFDocument.load(result.outputs[1].bytes);
        const a4Landscape = [PAGE_SIZE_PT.a4.height, PAGE_SIZE_PT.a4.width].map(round2);
        const a4Portrait = [PAGE_SIZE_PT.a4.width, PAGE_SIZE_PT.a4.height].map(round2);
        expect(pageSizes(first)).toEqual([a4Landscape, a4Portrait]);
        expect(pageSizes(second)).toEqual([a4Landscape]);
    });

    it('ignores merge=off for a single image and names the PDF after it', async () => {
        const result = await convertImageSourcesToPdf({
            sources: [source('only.png', [pngPage()])],
            options: { ...FIT, mergeIntoSinglePdf: false },
        });
        expect(result.outputs.map((item) => item.filename)).toEqual(['only.pdf']);
    });

    it('supports fixed page sizes with margins and cover clipping', async () => {
        const fitResult = await convertPreparedImagesToPdf({
            images: [{ name: 'fit.png', rotation: 0, ...pngPage() }],
            options: { ...FIT, margin: 'big' },
        });
        const fitDoc = await PDFDocument.load(fitResult.outputs[0].bytes);
        expect(pageSizes(fitDoc)).toEqual([[round2((40 * PX_TO_PT) + 80), round2((20 * PX_TO_PT) + 80)]]);

        const coverResult = await convertPreparedImagesToPdf({
            images: [{ name: 'cover.jpg', rotation: 180, ...jpgPage() }],
            options: { ...FIT, pageSize: 'letter', orientation: 'landscape', margin: 'small', fitMode: 'cover' },
        });
        const coverDoc = await PDFDocument.load(coverResult.outputs[0].bytes);
        expect(pageSizes(coverDoc)).toEqual([[PAGE_SIZE_PT.letter.height, PAGE_SIZE_PT.letter.width]]);
        expect(pageContent(coverDoc, 0)).toMatch(/20 20 752 572 re\s+W\s+n/);
    });

    it('uses the embed fallback when the original bytes fail to embed', async () => {
        const result = await convertPreparedImagesToPdf({
            images: [{
                name: 'tricky.jpg',
                format: 'jpeg',
                bytes: new Uint8Array([1, 2, 3, 4]),
                rotation: 0,
                onEmbedErrorFallback: async () => pngPage({ orientation: 1 }),
            }],
            options: A4_AUTO_SMALL,
        });

        expect(result.warnings).toEqual([]);
        const doc = await PDFDocument.load(result.outputs[0].bytes);
        expect(doc.getPageCount()).toBe(1);
    });

    it('warns on a corrupt image when another succeeds, and throws when all fail or aborted', async () => {
        const partial = await convertPreparedImagesToPdf({
            images: [
                { name: 'bad.png', format: 'png', bytes: new Uint8Array([0, 1, 2]), rotation: 0 },
                { name: 'good.jpg', rotation: 0, ...jpgPage() },
            ],
            options: A4_AUTO_SMALL,
        });
        expect(partial.warnings).toHaveLength(1);
        expect(partial.warnings[0].fileName).toBe('bad.png');
        expect(partial.outputs).toHaveLength(1);
        expect(partial.outputs[0].filename).toBe('good.pdf');

        await expect(convertPreparedImagesToPdf({
            images: [{ name: 'bad.png', format: 'png', bytes: new Uint8Array([0, 1, 2]), rotation: 0 }],
            options: A4_AUTO_SMALL,
        })).rejects.toThrow(/No images could be converted/);

        const controller = new AbortController();
        controller.abort();
        await expect(convertPreparedImagesToPdf({
            images: [{ name: 'good.png', rotation: 0, ...pngPage() }],
            options: A4_AUTO_SMALL,
            signal: controller.signal,
        })).rejects.toBeInstanceOf(ProcessingAbortError);
    });

    it('stops between images when cancelled mid-run', async () => {
        const controller = new AbortController();
        const sources: ImageToPdfSource[] = [
            {
                name: 'first.png',
                rotation: 0,
                prepare: async () => {
                    controller.abort();
                    return { pages: (async function* () { yield pngPage(); })() };
                },
            },
            source('second.png', [pngPage()]),
        ];
        await expect(convertImageSourcesToPdf({ sources, options: FIT, signal: controller.signal }))
            .rejects.toBeInstanceOf(ProcessingAbortError);
    });
});
