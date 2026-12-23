import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { pageNumberOverlay } from '@/lib/marks';
import { flattenEditedPdf } from '@/service/pdfEditService';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pagesFromRange, pdfOutput, readBytes } from './shared';
import { type PageNumberOptions } from './options';

export { formatNumber, pageNumberText } from '@/lib/marks';
export { DEFAULT_PAGE_NUMBER_OPTIONS, type NumberPosition, type PageNumberOptions } from './options';

export const run: Operation<PageNumberOptions> = (files, options, context) =>
    eachFile(files, context, 'Numbering', async (file, _index, report) => {
        const sourceBytes = await readBytes(file);
        const pageLayouts = pageLayoutsOf(await loadUnprotectedPdf(sourceBytes));
        const chosen = pagesFromRange(options.ranges, pageLayouts.length);
        const { bytes } = await flattenEditedPdf({
            sourceBytes,
            pageLayouts,
            images: {},
            overlays: chosen.map((page, order) => pageNumberOverlay(options, pageLayouts[page], order, chosen.length)),
            originalFilename: file.name,
            signal: context.signal,
            onProgress: ({ completed, total }) => report(completed / total),
        });
        return pdfOutput(file.name, 'numbered', bytes);
    });
