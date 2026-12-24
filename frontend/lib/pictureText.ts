import { encodeCanvas, get2d, releaseCanvas } from '@/lib/canvas';
import { viewportRectToPdfDraw } from '@/lib/editCoords';
import { addInvisibleWords, type PlacedWord } from '@/lib/invisibleText';
import { renderPdfjsPage, type PdfjsPage } from '@/lib/pdfjs';
import { join, placeText, readGlyphs, type Area } from '@/lib/placedText';
import type { PageLayout } from '@/types/editOverlay';
import { PDFName, type PDFDocument, type PDFPage } from 'pdf-lib';

/**
 * Words of a page with the area each one takes, in the unit of the page from the top left. Turned text is left out.
 * A piece of text in which the words could not be told apart is given as one.
 */
export const wordsOnPage = async (page: PdfjsPage): Promise<PlacedWord[]> => {
    const viewport = page.getViewport({ scale: 1 / page.userUnit });
    const content = await page.getTextContent();
    const places = placeText(content, await readGlyphs(page), viewport, { side: 0, below: 0.2, above: 0.8 });
    return content.items.flatMap((item, position) => {
        if (!('str' in item) || !item.str.trim()) return [];
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        const direction = Math.hypot(item.transform[0], item.transform[1]) || 1;
        const [endX, endY] = viewport.convertToViewportPoint(item.transform[4] + (item.transform[0] / direction), item.transform[5] + (item.transform[1] / direction));
        if (Math.abs(endY - y) > 0.05 || endX < x) return [];
        const { letters, exact } = places[position];
        // Text that runs from top to bottom is given letter by letter.
        const parts = !exact ? /\S.*\S|\S/g : item.dir === 'ttb' ? /\S/gu : /\S+/g;
        return Array.from(item.str.matchAll(parts), ({ index, 0: text }) => ({ text, ...join(letters.slice(index, index + text.length).filter((area): area is Area => area !== null)) }));
    });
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
