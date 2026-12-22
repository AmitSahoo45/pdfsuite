import { degrees } from 'pdf-lib';

import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import type { Operation } from '@/types/operation';

import { eachFile, pageRotation, pagesFromRange, pdfOutput, readBytes, visibleBox } from './shared';

export interface RotateOptions {
    angle: 90 | 180 | 270;
    which: 'all' | 'portrait' | 'landscape' | 'range';
    ranges: string;
    /** Exact turns chosen page by page: file index, page index, degrees. Replaces the settings above. */
    pages?: Record<number, Record<number, number>>;
}

export const DEFAULT_ROTATE_OPTIONS: RotateOptions = { angle: 90, which: 'all', ranges: '' };

export const run: Operation<RotateOptions> = (files, options, context) =>
    eachFile(files, context, 'Turning', async (file, index) => {
        const doc = await loadUnprotectedPdf(await readBytes(file));
        const pages = doc.getPages();
        const turn = (page: number, angle: number) =>
            pages[page].setRotation(degrees((pageRotation(pages[page]) + angle + 360) % 360));

        if (options.pages) {
            for (const [page, angle] of Object.entries(options.pages[index] ?? {})) turn(Number(page), angle);
        } else {
            for (const page of pagesFromRange(options.which === 'range' ? options.ranges : '', pages.length)) {
                const box = visibleBox(pages[page]);
                const wide = (box.width > box.height) !== (pageRotation(pages[page]) % 180 !== 0);
                if (options.which === 'portrait' && wide) continue;
                if (options.which === 'landscape' && !wide) continue;
                turn(page, options.angle);
            }
        }
        return pdfOutput(file.name, 'rotated', await doc.save());
    });
