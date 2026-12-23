import { encodeCanvas, get2d, releaseCanvas } from '@/lib/canvas';
import { viewportRectToPdfDraw } from '@/lib/editCoords';
import { addInvisibleWords, type PlacedWord } from '@/lib/invisibleText';
import { renderPdfjsPage, type PdfjsPage } from '@/lib/pdfjs';
import type { PageLayout } from '@/types/editOverlay';
import { PDFName, type PDFDocument, type PDFPage } from 'pdf-lib';

/** Words of a page with the area each one takes, in points from the top left. Turned text is left out. */
export const wordsOnPage = async (page: PdfjsPage): Promise<PlacedWord[]> => {
    const viewport = page.getViewport({ scale: 1 });
    const words: PlacedWord[] = [];
    for (const item of (await page.getTextContent()).items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        const direction = Math.hypot(item.transform[0], item.transform[1]) || 1;
        const [endX, endY] = viewport.convertToViewportPoint(item.transform[4] + (item.transform[0] / direction), item.transform[5] + (item.transform[1] / direction));
        if (Math.abs(endY - y) > 0.05 || endX < x) continue;
        const size = Math.hypot(item.transform[2], item.transform[3]);
        const share = item.width / item.str.length;
        const rtl = item.dir === 'rtl';
        for (const match of item.str.matchAll(/\S+/g)) {
            const from = rtl ? item.str.length - match.index - match[0].length : match.index;
            words.push({ text: match[0], left: x + (from * share), right: x + ((from + match[0].length) * share), top: y - (size * 0.8), bottom: y + (size * 0.2) });
        }
    }
    return words;
};

/**
 * Replaces everything on a page by a picture of it, with the words kept as text that can be selected.
 * `paint` can draw on the picture first.
 */
export const replaceByPicture = async (
    doc: PDFDocument, page: PDFPage, layout: PageLayout, view: PdfjsPage, words: PlacedWord[],
    { dpi, paint }: { dpi: number; paint?: (pen: ReturnType<typeof get2d>, width: number, height: number) => void },
): Promise<void> => {
    const { canvas } = await renderPdfjsPage(view, { scale: dpi / 72 });
    paint?.(get2d(canvas), canvas.width, canvas.height);
    const image = await doc.embedJpg(await encodeCanvas(canvas, 'image/jpeg', 0.88));
    releaseCanvas(canvas);
    for (const key of ['Contents', 'Resources', 'Annots', 'Group', 'Metadata', 'PieceInfo', 'Thumb', 'AA', 'StructParents', 'B']) page.node.delete(PDFName.of(key));
    page.node.set(PDFName.of('Resources'), doc.context.obj({}));
    const place = viewportRectToPdfDraw(layout, { x: 0, y: 0, width: layout.width, height: layout.height });
    page.drawImage(image, { x: place.x, y: place.y, width: place.width, height: place.height, rotate: { type: 'degrees', angle: place.rotateDeg } as never });
    addInvisibleWords(doc, page, layout, words);
};
