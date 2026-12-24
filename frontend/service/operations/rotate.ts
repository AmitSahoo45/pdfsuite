import { degrees } from 'pdf-lib';

import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { savePdf } from '@/lib/savePdf';
import type { Operation } from '@/types/operation';

import { eachFile, pageRotation, pagesFromRange, pdfOutput, readBytes, visibleBox } from './shared';
import { type RotateOptions } from './options';

export { DEFAULT_ROTATE_OPTIONS, type RotateOptions } from './options';

export const run: Operation<RotateOptions> = (files, options, context) =>
    eachFile(files, context, 'Turning', async (file, index) => {
        const doc = await loadUnprotectedPdf(await readBytes(file));
        const pages = doc.getPages();
        const turn = (page: number, angle: number) =>
            pages[page].setRotation(degrees((pageRotation(pages[page]) + angle + 360) % 360));

        const byHand = options.pages?.[index] ?? {};
        for (const page of pagesFromRange(options.which === 'range' ? options.ranges : '', pages.length)) {
            if (byHand[page] !== undefined) {
                turn(page, byHand[page]);
                continue;
            }
            const box = visibleBox(pages[page]);
            const wide = (box.width > box.height) !== (pageRotation(pages[page]) % 180 !== 0);
            if (options.which === 'portrait' && wide) continue;
            if (options.which === 'landscape' && !wide) continue;
            turn(page, options.angle);
        }
        return pdfOutput(file.name, 'rotated', await savePdf(doc));
    });
