import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

import { createCanvas, encodeCanvas, get2d, prepareCanvas } from '@/lib/canvas';
import { openPdfjs, renderPdfjsPage } from '@/lib/pdfjs';
import type { OperationContext, OperationFile, OperationOutput } from '@/types/operation';

export const quiet: OperationContext = { onProgress: () => { } };

export const makePdf = async (texts: string[], options: { rotate?: number; size?: [number, number] } = {}): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const text of texts) {
        const page = doc.addPage(options.size ?? [400, 600]);
        page.drawText(text, { x: 50, y: 500, size: 24, font, color: rgb(0, 0, 0) });
        if (options.rotate) page.setRotation(degrees(options.rotate));
    }
    return doc.save();
};

export const asFile = (bytes: Uint8Array, name = 'sample.pdf', type = 'application/pdf'): OperationFile =>
    ({ name, blob: new File([bytes as BlobPart], name, { type }) });

export const textOf = async (bytes: Uint8Array): Promise<string[]> => {
    const doc = await openPdfjs(bytes);
    const pages: string[] = [];
    for (let index = 1; index <= doc.numPages; index += 1) {
        const content = await (await doc.getPage(index)).getTextContent();
        pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' ').replace(/\s+/g, ' ').trim());
    }
    await doc.destroy();
    return pages;
};

/** RGB of one spot, as fractions of the page seen on screen. */
export const pixelAt = async (bytes: Uint8Array, x: number, y: number, page = 1): Promise<[number, number, number]> => {
    const doc = await openPdfjs(bytes);
    const { canvas } = await renderPdfjsPage(await doc.getPage(page), { scale: 1 });
    const { data } = get2d(canvas).getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1);
    await doc.destroy();
    return [data[0], data[1], data[2]];
};

export const noisyPhoto = async (width: number, height: number): Promise<Uint8Array> => {
    await prepareCanvas();
    const canvas = createCanvas(width, height);
    const context = get2d(canvas);
    const image = context.createImageData(width, height);
    for (let index = 0; index < image.data.length; index += 4) {
        const at = index / 4;
        image.data[index] = (at % width) / width * 200 + ((at * 7919) % 40);
        image.data[index + 1] = (at / width) / height * 200 + ((at * 104729) % 40);
        image.data[index + 2] = 120 + ((at * 31) % 30);
        image.data[index + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return encodeCanvas(canvas, 'image/jpeg', 0.95);
};

export const only = (outputs: OperationOutput[]): Uint8Array => {
    if (outputs.length !== 1) throw new Error(`Expected one output, got ${outputs.length}`);
    return outputs[0].bytes;
};
