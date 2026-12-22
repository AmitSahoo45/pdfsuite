import { PDFArray, PDFDocument, PDFName } from 'pdf-lib';

import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { watermarkOverlays } from '@/lib/marks';
import { flattenEditedPdf } from '@/service/pdfEditService';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pagesFromRange, pdfOutput, readBytes } from './shared';
import { type WatermarkOptions } from './options';

export { DEFAULT_WATERMARK_OPTIONS, type NinePosition, type WatermarkOptions } from './options';

/** The engine adds its drawing as the last content stream; under the page it has to be the first. */
const moveBehindContent = async (bytes: Uint8Array, pages: number[]): Promise<Uint8Array> => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    for (const index of pages) {
        const { node } = doc.getPage(index);
        const contents = node.Contents();
        if (!(contents instanceof PDFArray) || contents.size() < 2) continue;
        const last = contents.size() - 1;
        const reordered = doc.context.obj([contents.get(last), ...contents.asArray().slice(0, last)]);
        node.set(PDFName.of('Contents'), reordered);
    }
    return doc.save();
};

export const run: Operation<WatermarkOptions> = (files, options, context) => {
    if (options.kind === 'text' && !options.text.trim()) throw new Error('Type the watermark text first.');
    if (options.kind === 'image' && !options.image) throw new Error('Choose the watermark image first.');

    return eachFile(files, context, 'Marking', async (file, _index, report) => {
        const sourceBytes = await readBytes(file);
        const pageLayouts = pageLayoutsOf(await loadUnprotectedPdf(sourceBytes));
        const chosen = pagesFromRange(options.ranges, pageLayouts.length);
        const { bytes } = await flattenEditedPdf({
            sourceBytes,
            pageLayouts,
            images: options.image ? { watermark: options.image } : {},
            overlays: chosen.flatMap((page) => watermarkOverlays(options, pageLayouts[page])),
            originalFilename: file.name,
            signal: context.signal,
            onProgress: ({ completed, total }) => report(completed / total),
        });
        return pdfOutput(file.name, 'watermarked', options.layer === 'under' ? await moveBehindContent(bytes, chosen) : bytes);
    });
};
