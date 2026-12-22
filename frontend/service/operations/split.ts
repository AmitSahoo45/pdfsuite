import { PDFDocument } from 'pdf-lib';

import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { splitPdfFiles } from '@/service/pdfSplitService';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { eachFile, pdfOutput, readBytes, uniqueNames } from './shared';

export interface SplitOptions {
    mode: 'range' | 'extract-all' | 'extract-selected' | 'fixed' | 'size';
    /** "1-3, 7" for `range` and `extract-selected`. */
    ranges: string;
    every: number;
    /** Largest size of each part, for `size`. */
    maxMegabytes: number;
    oneFile: boolean;
}

export const DEFAULT_SPLIT_OPTIONS: SplitOptions = { mode: 'range', ranges: '', every: 1, maxMegabytes: 5, oneFile: false };

const partOf = async (source: PDFDocument, start: number, end: number): Promise<Uint8Array> => {
    const part = await PDFDocument.create();
    const pages = await part.copyPages(source, Array.from({ length: end - start }, (_, index) => start + index));
    pages.forEach((page) => part.addPage(page));
    return part.save();
};

export const run: Operation<SplitOptions> = async (files, options, context) => {
    if (options.mode === 'size') {
        const limit = options.maxMegabytes * 1024 * 1024;
        const tooLarge: string[] = [];
        const result = await eachFile(files, context, 'Splitting', async (file, _index, report) => {
            const source = await loadUnprotectedPdf(await readBytes(file));
            const count = source.getPageCount();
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
                    tooLarge.push(`Page ${start + 1} of ${file.name} is larger than the limit by itself.`);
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
            return parts.map((bytes, index) => pdfOutput(file.name, `part-${index + 1}`, bytes));
        });
        return { ...result, warnings: [...result.warnings, ...tooLarge] };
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
