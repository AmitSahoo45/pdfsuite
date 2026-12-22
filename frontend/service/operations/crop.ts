import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import type { Operation } from '@/types/operation';

import { eachFile, pageRotation, pagesFromRange, pdfOutput, readBytes, visibleBox } from './shared';

/** The part of the page to keep, as fractions of the page as it is shown, from its top left corner. */
export interface CropArea {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface CropOptions {
    area: CropArea;
    ranges: string;
    /** Different areas for single pages, by page index. */
    perPage?: Record<number, CropArea>;
}

/** Turns an area on the displayed page into fractions of the unrotated page, from its bottom left corner. */
export const areaToUnrotated = ({ x, y, width, height }: CropArea, rotation: number): CropArea => {
    switch (rotation) {
        case 90: return { x: y, y: x, width: height, height: width };
        case 180: return { x: 1 - x - width, y, width, height };
        case 270: return { x: 1 - y - height, y: 1 - x - width, width: height, height: width };
        default: return { x, y: 1 - y - height, width, height };
    }
};

export const run: Operation<CropOptions> = (files, options, context) =>
    eachFile(files, context, 'Cropping', async (file) => {
        const doc = await loadUnprotectedPdf(await readBytes(file));
        const pages = doc.getPages();
        const chosen = new Set(pagesFromRange(options.ranges, pages.length));
        pages.forEach((page, index) => {
            const area = options.perPage?.[index] ?? (chosen.has(index) ? options.area : null);
            if (!area) return;
            const box = visibleBox(page);
            const keep = areaToUnrotated(area, pageRotation(page));
            const x = box.x + (keep.x * box.width);
            const y = box.y + (keep.y * box.height);
            const width = Math.max(3, keep.width * box.width);
            const height = Math.max(3, keep.height * box.height);
            page.setCropBox(x, y, width, height);
            // Printers and some viewers use the other boxes; keep them all the same.
            page.setTrimBox(x, y, width, height);
            page.setBleedBox(x, y, width, height);
            page.setArtBox(x, y, width, height);
        });
        return pdfOutput(file.name, 'cropped', await doc.save());
    });
