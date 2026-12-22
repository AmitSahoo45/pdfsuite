import { PDFArray, PDFDocument, PDFName } from 'pdf-lib';

import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { flattenEditedPdf } from '@/service/pdfEditService';
import type { EditImageBytes, OverlayObject, PageLayout } from '@/types/editOverlay';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pagesFromRange, pdfOutput, readBytes } from './shared';

export type NinePosition =
    | 'top-left' | 'top-center' | 'top-right'
    | 'middle-left' | 'middle-center' | 'middle-right'
    | 'bottom-left' | 'bottom-center' | 'bottom-right';

export interface WatermarkOptions {
    kind: 'text' | 'image';
    text: string;
    image?: EditImageBytes & { width: number; height: number };
    /** Text size in points, or image width as a share of the page width (0 to 1). */
    fontSize: number;
    imageScale: number;
    bold: boolean;
    color: string;
    opacity: number;
    rotation: number;
    placement: 'single' | 'tile';
    position: NinePosition;
    layer: 'over' | 'under';
    ranges: string;
}

export const DEFAULT_WATERMARK_OPTIONS: WatermarkOptions = {
    kind: 'text', text: 'DRAFT', fontSize: 72, imageScale: 0.4, bold: true, color: '#b8102f', opacity: 0.25,
    rotation: -45, placement: 'single', position: 'middle-center', layer: 'over', ranges: '',
};

/** Good enough to place a box; the engine measures the real width when it centres the text. */
const estimateTextWidth = (text: string, size: number, bold: boolean) => [...text].length * size * (bold ? 0.66 : 0.6);

export const watermarkOverlays = (options: WatermarkOptions, page: PageLayout): OverlayObject[] => {
    const isImage = options.kind === 'image' && options.image;
    let width: number;
    let height: number;
    if (isImage) {
        width = page.width * options.imageScale;
        height = width * (options.image!.height / options.image!.width);
    } else {
        width = estimateTextWidth(options.text, options.fontSize, options.bold);
        height = options.fontSize * 1.25;
    }

    const at = (centerX: number, centerY: number, id: string): OverlayObject => {
        const base = {
            id, pageIndex: page.pageIndex, rotation: options.rotation, opacity: options.opacity,
            x: centerX - (width / 2), y: centerY - (height / 2), width, height,
        };
        return isImage
            ? { ...base, kind: 'image', imageId: 'watermark' }
            : {
                ...base, kind: 'text', content: options.text, fontSize: options.fontSize, color: options.color,
                // Extra width keeps a wide line from wrapping; the text stays centred on the same point.
                align: 'center', bold: options.bold, x: centerX - width, width: width * 2,
            };
    };

    // Size of the turned box, so corner positions stay on the page.
    const angle = (options.rotation * Math.PI) / 180;
    const outerWidth = (Math.abs(Math.cos(angle)) * width) + (Math.abs(Math.sin(angle)) * height);
    const outerHeight = (Math.abs(Math.sin(angle)) * width) + (Math.abs(Math.cos(angle)) * height);

    if (options.placement === 'tile') {
        const stepX = Math.max(60, outerWidth * 1.25);
        const stepY = Math.max(60, outerHeight * 1.35);
        const marks: OverlayObject[] = [];
        for (let row = 0, y = stepY / 2; y - (outerHeight / 2) < page.height; row += 1, y += stepY) {
            for (let x = row % 2 ? 0 : stepX / 2; x - (outerWidth / 2) < page.width; x += stepX)
                marks.push(at(x, y, `mark-${page.pageIndex}-${marks.length}`));
        }
        return marks;
    }

    const margin = 24;
    const [vertical, horizontal] = options.position.split('-');
    const x = horizontal === 'left' ? margin + (outerWidth / 2) : horizontal === 'right' ? page.width - margin - (outerWidth / 2) : page.width / 2;
    const y = vertical === 'top' ? margin + (outerHeight / 2) : vertical === 'bottom' ? page.height - margin - (outerHeight / 2) : page.height / 2;
    return [at(x, y, `mark-${page.pageIndex}`)];
};

/** The engine adds its drawing as the last content stream; under the page it has to be the first. */
const moveBehindContent = async (bytes: Uint8Array, pages: number[]): Promise<Uint8Array> => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    for (const index of pages) {
        const { node } = doc.getPage(index);
        const contents = node.Contents();
        if (!(contents instanceof PDFArray) || contents.size() < 2) continue;
        const last = contents.size() - 1;
        const reordered = doc.context.obj([contents.get(last), ...contents.asArray().slice(0, last)]);
        node.set(PDFName.of('Contents'), reordered);
    }
    return doc.save();
};

export const run: Operation<WatermarkOptions> = (files, options, context) => {
    if (options.kind === 'text' && !options.text.trim()) throw new Error('Type the watermark text first.');
    if (options.kind === 'image' && !options.image) throw new Error('Choose the watermark image first.');

    return eachFile(files, context, 'Marking', async (file, _index, report) => {
        const sourceBytes = await readBytes(file);
        const pageLayouts = pageLayoutsOf(await loadUnprotectedPdf(sourceBytes));
        const chosen = pagesFromRange(options.ranges, pageLayouts.length);
        const { bytes } = await flattenEditedPdf({
            sourceBytes,
            pageLayouts,
            images: options.image ? { watermark: options.image } : {},
            overlays: chosen.flatMap((page) => watermarkOverlays(options, pageLayouts[page])),
            originalFilename: file.name,
            signal: context.signal,
            onProgress: ({ completed, total }) => report(completed / total),
        });
        return pdfOutput(file.name, 'watermarked', options.layer === 'under' ? await moveBehindContent(bytes, chosen) : bytes);
    });
};
