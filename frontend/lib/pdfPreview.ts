import { loadCanvas, loadReader } from './reader';

/** A small picture of the first page, how many pages there are, and whether the file limits what may be done with it. */
export const drawPdfPreview = async (file: Blob, edge = 360): Promise<{ pages: number; preview: string; limited: boolean }> => {
    const [{ hasLimits, openPdfjs, renderPdfjsPage }, { encodeCanvas, releaseCanvas }] = await Promise.all([loadReader(), loadCanvas()]);
    const doc = await openPdfjs(file);
    try {
        const limited = await hasLimits(doc);
        const page = await doc.getPage(1);
        const { width, height } = page.getViewport({ scale: 1 });
        const { canvas } = await renderPdfjsPage(page, { scale: edge / Math.max(width, height) });
        const bytes = await encodeCanvas(canvas, 'image/webp', 0.85);
        releaseCanvas(canvas);
        return { pages: doc.numPages, preview: URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/webp' })), limited };
    } finally {
        await doc.destroy();
    }
};
