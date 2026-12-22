import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

import { encodeCanvas, releaseCanvas, type ImageFormat } from '@/lib/canvas';
import { openPdfjs, renderPdfjsPage } from '@/lib/pdfjs';
import { throwIfAborted } from '@/service/processing';
import type { Operation, OperationOutput } from '@/types/operation';

import { baseNameOf, eachFile, pagesFromRange, readBytes } from './shared';

export interface PdfToImageOptions {
    /** Whole pages, or the pictures inside them. */
    mode: 'pages' | 'pictures';
    format: 'jpg' | 'png' | 'webp';
    dpi: number;
    quality: number;
    ranges: string;
    transparent: boolean;
}

export const DEFAULT_PDF_TO_IMAGE_OPTIONS: PdfToImageOptions = { mode: 'pages', format: 'jpg', dpi: 150, quality: 0.9, ranges: '', transparent: false };

const MIME: Record<PdfToImageOptions['format'], ImageFormat> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** JPEG and JPEG 2000 pictures come out byte for byte. */
const extractPictures = async (bytes: Uint8Array, base: string): Promise<OperationOutput[]> => {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const outputs: OperationOutput[] = [];
    for (const [, object] of doc.context.enumerateIndirectObjects()) {
        if (!(object instanceof PDFRawStream) || object.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
        const filter = object.dict.lookup(PDFName.of('Filter'))?.toString().replace(/[[\]\s]/g, '');
        const kind = filter === '/DCTDecode' ? ['jpg', 'image/jpeg'] : filter === '/JPXDecode' ? ['jp2', 'image/jp2'] : null;
        if (kind) outputs.push({ filename: `${base}-picture-${outputs.length + 1}.${kind[0]}`, mimeType: kind[1], bytes: object.contents.slice() });
    }
    return outputs;
};

export const run: Operation<PdfToImageOptions> = (files, options, context) =>
    eachFile(files, context, 'Converting', async (file, _index, report) => {
        const bytes = await readBytes(file);
        const base = baseNameOf(file.name);
        if (options.mode === 'pictures') {
            const pictures = await extractPictures(bytes, base);
            if (pictures.length === 0) throw new Error(`${file.name} has no photos to take out. Save its pages as images instead.`);
            return pictures;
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
