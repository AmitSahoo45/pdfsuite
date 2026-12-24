import { PDFDocument } from 'pdf-lib';

import { SIGNATURE_WARNING } from '@/lib/digitalSignature';
import { openPages } from '@/lib/pageCopies';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { savePdf } from '@/lib/savePdf';
import { KEEP_WITH_ORGANIZE, splitPdfFiles } from '@/service/pdfSplitService';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { uniqueNames } from '@/lib/uniqueNames';

import { eachFile, pdfOutput, readBytes } from './shared';
import { type SplitOptions } from './options';

export { DEFAULT_SPLIT_OPTIONS, type SplitOptions } from './options';

const partOf = async (source: ReturnType<typeof openPages>, start: number, end: number): Promise<Uint8Array> => {
    const part = await PDFDocument.create();
    const pages = source.copyTo(part, Array.from({ length: end - start }, (_, index) => start + index));
    pages.forEach((page) => part.addPage(page));
    return savePdf(part);
};

export const run: Operation<SplitOptions> = async (files, options, context) => {
    if (options.mode === 'size') {
        const limit = options.maxMegabytes * 1024 * 1024;
        const notes: string[] = [];
        const result = await eachFile(files, context, 'Splitting', async (file, _index, report) => {
            const doc = await loadUnprotectedPdf(await readBytes(file));
            const source = openPages(doc);
            const count = doc.getPageCount();
            const parts: Uint8Array[] = [];
            let start = 0;
            while (start < count) {
                throwIfAborted(context.signal);
                report(start / count);
                // Shared fonts make sizes unpredictable, so search for the longest run that fits.
                let low = start + 1;
                let high = count;
                let best = await partOf(source, start, low);
                if (best.length > limit) {
                    notes.push(`Page ${start + 1} of ${file.name} is larger than the limit by itself.`);
                    high = low;
                }
                while (low < high) {
                    const middle = Math.ceil((low + high) / 2);
                    const candidate = await partOf(source, start, middle);
                    if (candidate.length <= limit) {
                        low = middle;
                        best = candidate;
                    } else {
                        high = middle - 1;
                    }
                }
                parts.push(best);
                start = low;
            }
            if (source.signed) notes.push(`${file.name}: ${SIGNATURE_WARNING}`);
            const loss = source.lossOf(doc.getPageIndices());
            if (loss) notes.push(`${file.name}: ${loss} ${KEEP_WITH_ORGANIZE}`);
            return parts.map((bytes, index) => pdfOutput(file.name, `part-${index + 1}`, bytes));
        });
        return { ...result, warnings: [...result.warnings, ...notes] };
    }

    const result = await splitPdfFiles({
        files: files.map((file) => ({ name: file.name, file: file.blob as File, rotation: file.rotation ?? 0 })),
        mode: options.mode,
        rangeInput: options.ranges,
        selectedPagesInput: options.ranges,
        fixedChunkSize: options.every,
        mergeOutputs: options.oneFile,
        signal: context.signal,
        onProgress: ({ completed, total, currentFileName }) =>
            context.onProgress({ label: `Splitting ${currentFileName}`, fraction: completed / total }),
    });
    return {
        outputs: uniqueNames(result.outputs),
        warnings: result.warnings.map((warning) => `${warning.fileName}: ${warning.message}`),
    };
};
