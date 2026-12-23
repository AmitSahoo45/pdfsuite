/** A small picture of the first page, and how many pages there are. */
export const drawPdfPreview = async (file: Blob, { password, edge = 360 }: { password?: string; edge?: number } = {}): Promise<{ pages: number; preview: string }> => {
    const [{ openPdfjs, renderPdfjsPage }, { encodeCanvas, releaseCanvas }] = await Promise.all([import('@/lib/pdfjs'), import('@/lib/canvas')]);
    const doc = await openPdfjs(new Uint8Array(await file.arrayBuffer()), password);
    try {
        const page = await doc.getPage(1);
        const { width, height } = page.getViewport({ scale: 1 });
        const { canvas } = await renderPdfjsPage(page, { scale: edge / Math.max(width, height) });
        const bytes = await encodeCanvas(canvas, 'image/webp', 0.85);
        releaseCanvas(canvas);
        return { pages: doc.numPages, preview: URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/webp' })) };
    } finally {
        await doc.destroy();
    }
};
