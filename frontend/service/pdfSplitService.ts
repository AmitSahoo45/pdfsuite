import { degrees, PDFDocument } from 'pdf-lib';

import { FileGoneError, readChosen } from '@/lib/chosenFile';
import { SIGNATURE_WARNING } from '@/lib/digitalSignature';
import { openPages } from '@/lib/pageCopies';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { savePdf } from '@/lib/savePdf';
import {
    buildFixedPageGroups,
    expandRangesToPageIndices,
    getPdfBaseName,
    parsePageRanges,
} from '@/lib/splitUtils';
import { isAbortError, throwIfAborted } from '@/service/processing';
import type { ToolProcessingProgress } from '@/types/toolProcessing';

import type { PdfSourceFile } from './pdfMergeService';

export type SplitMode = 'range' | 'extract-all' | 'extract-selected' | 'fixed';

export interface SplitWarning {
    fileName: string;
    message: string;
}

export interface SplitOutputFile {
    filename: string;
    bytes: Uint8Array;
    mimeType: 'application/pdf';
}

export interface SplitPdfOptions {
    files: PdfSourceFile[];
    mode: SplitMode;
    rangeInput: string;
    selectedPagesInput: string;
    fixedChunkSize: number;
    mergeOutputs: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: ToolProcessingProgress) => void;
}

export interface SplitPdfResult {
    outputs: SplitOutputFile[];
    warnings: SplitWarning[];
}

/** What to do about a lost form or lost bookmarks. */
export const KEEP_WITH_ORGANIZE = 'To keep them, delete the other pages with Organize PDF instead.';

const addPagesWithRotation = (
    target: PDFDocument,
    source: ReturnType<typeof openPages>,
    indices: number[],
    rotation: number
) => {
    source.copyTo(target, indices).forEach((page) => {
        const originalRotation = page.getRotation().angle;
        page.setRotation(degrees((originalRotation + rotation) % 360));
        target.addPage(page);
    });
};

const createOutputPdf = async (
    source: ReturnType<typeof openPages>,
    indices: number[],
    rotation: number
): Promise<Uint8Array> => {
    const outDoc = await PDFDocument.create();
    addPagesWithRotation(outDoc, source, indices, rotation);
    return savePdf(outDoc);
};

export const splitPdfFiles = async ({
    files,
    mode,
    rangeInput,
    selectedPagesInput,
    fixedChunkSize,
    mergeOutputs,
    signal,
    onProgress,
}: SplitPdfOptions): Promise<SplitPdfResult> => {
    throwIfAborted(signal);

    const warnings: SplitWarning[] = [];
    const outputs: SplitOutputFile[] = [];
    const total = files.length;
    let completed = 0;
    let gone: FileGoneError | null = null;

    const mergedDoc = mergeOutputs ? await PDFDocument.create() : null;

    for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
        throwIfAborted(signal);

        const fileMeta = files[fileIndex];
        try {
            const sourceBytes = await readChosen(fileMeta.file);
            throwIfAborted(signal);

            const sourceDoc = await loadUnprotectedPdf(sourceBytes);
            const pageCount = sourceDoc.getPageCount();
            const baseName = getPdfBaseName(fileMeta.name);
            const outputPrefix = files.length > 1
                ? `${fileIndex + 1}_${baseName}`
                : baseName;

            if (pageCount === 0) {
                warnings.push({
                    fileName: fileMeta.name,
                    message: 'File has no pages and was skipped.',
                });
                continue;
            }

            const parts: { suffix: string; indices: number[] }[] = [];
            if (mode === 'fixed') {
                buildFixedPageGroups(pageCount, fixedChunkSize).forEach((indices, index) => parts.push({ suffix: `part_${index + 1}`, indices }));
            } else if (mode === 'extract-all') {
                sourceDoc.getPageIndices().forEach((index) => parts.push({ suffix: `page_${index + 1}`, indices: [index] }));
            } else {
                const parsed = parsePageRanges(mode === 'range' ? rangeInput : selectedPagesInput, pageCount);
                if (!parsed.ok) {
                    warnings.push({ fileName: fileMeta.name, message: parsed.error });
                    continue;
                }
                if (mode === 'range') {
                    parsed.ranges.forEach((range) => parts.push({ suffix: `pages_${range.start}-${range.end}`, indices: expandRangesToPageIndices([range]) }));
                } else {
                    expandRangesToPageIndices(parsed.ranges, { dedupe: true }).forEach((index) => parts.push({ suffix: `page_${index + 1}`, indices: [index] }));
                }
            }

            const source = openPages(sourceDoc);
            const used = parts.flatMap(({ indices }) => indices);
            if (mergedDoc) {
                // All pages in one go, so that what they share is stored once.
                addPagesWithRotation(mergedDoc, source, used, fileMeta.rotation);
            } else {
                for (const { suffix, indices } of parts) {
                    throwIfAborted(signal);
                    outputs.push({
                        filename: `${outputPrefix}_${suffix}.pdf`,
                        bytes: await createOutputPdf(source, indices, fileMeta.rotation),
                        mimeType: 'application/pdf',
                    });
                }
            }
            if (source.signed)
                warnings.push({ fileName: fileMeta.name, message: SIGNATURE_WARNING });
            const loss = source.lossOf(used);
            if (loss)
                warnings.push({ fileName: fileMeta.name, message: `${loss} ${KEEP_WITH_ORGANIZE}` });
        } catch (error) {
            if (isAbortError(error))
                throw error;
            if (error instanceof FileGoneError)
                gone ??= error;

            warnings.push({
                fileName: fileMeta.name,
                message: error instanceof Error
                    ? error.message
                    : 'Error processing file during split.',
            });
        } finally {
            completed += 1;
            onProgress?.({
                completed,
                total,
                currentFileName: fileMeta.name,
                stage: 'split',
            });
        }
    }

    throwIfAborted(signal);

    if (mergeOutputs && mergedDoc) {
        if (mergedDoc.getPageCount() > 0) {
            outputs.push({
                filename: 'split_output.pdf',
                bytes: await savePdf(mergedDoc),
                mimeType: 'application/pdf',
            });
        }
    }

    if (outputs.length === 0)
        throw gone ?? new Error('No output files were generated. Check your split settings.');

    return {
        outputs,
        warnings,
    };
};
