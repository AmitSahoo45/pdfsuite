import type { FigureBlock, PageContent } from '@/types/pdfLayout';

import { createCanvas, get2d, releaseCanvas, type AnyCanvas } from './canvas';
import { blocksOf } from './pdfLayout';
import { renderPdfjsPage, type PdfjsDocument } from './pdfjs';

/** Cuts the figures out of a drawn page, so masks, clipping and charts look as they do in the PDF. */
export const cropFigures = async (doc: PdfjsDocument, page: PageContent, dpi = 200): Promise<Map<FigureBlock, AnyCanvas>> => {
    const figures = blocksOf(page).filter((block): block is FigureBlock => block.kind === 'figure');
    const cut = new Map<FigureBlock, AnyCanvas>();
    if (figures.length === 0) return cut;
    const { canvas, scale } = await renderPdfjsPage(await doc.getPage(page.pageIndex + 1), { scale: dpi / 72 });
    for (const figure of figures) {
        const left = Math.max(0, Math.round(figure.box.left * scale));
        const top = Math.max(0, Math.round(figure.box.top * scale));
        const width = Math.min(canvas.width - left, Math.round((figure.box.right - figure.box.left) * scale));
        const height = Math.min(canvas.height - top, Math.round((figure.box.bottom - figure.box.top) * scale));
        if (width < 4 || height < 4) continue;
        const target = createCanvas(width, height);
        get2d(target).drawImage(canvas, left, top, width, height, 0, 0, width, height);
        cut.set(figure, target);
    }
    releaseCanvas(canvas);
    return cut;
};
