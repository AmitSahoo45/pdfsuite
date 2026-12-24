import type { PDFDocument, SaveOptions } from 'pdf-lib';

/**
 * Writes the finished file. pdf-lib rests after every 50 objects to keep a page responsive. In a worker that
 * only adds time: half a minute for 500 tagged pages.
 */
export const savePdf = (doc: Pick<PDFDocument, 'save'>, options: SaveOptions = {}): Promise<Uint8Array> =>
    doc.save({ objectsPerTick: typeof document === 'undefined' ? Infinity : 50, ...options });
