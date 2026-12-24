import { degrees, PDFDocument } from 'pdf-lib';

import { FileGoneError, readChosen } from '@/lib/chosenFile';
import { SIGNATURE_WARNING } from '@/lib/digitalSignature';
import { openPages } from '@/lib/pageCopies';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { savePdf } from '@/lib/savePdf';
import { isAbortError, throwIfAborted } from '@/service/processing';
import type { ToolProcessingProgress } from '@/types/toolProcessing';

export interface PdfSourceFile {
    name: string;
    file: File;
    rotation: number;
}

export interface MergeWarning {
    fileName: string;
    message: string;
}

export interface MergePdfOptions {
    files: PdfSourceFile[];
    signal?: AbortSignal;
    onProgress?: (progress: ToolProcessingProgress) => void;
}

export interface MergePdfResult {
    bytes: Uint8Array;
    warnings: MergeWarning[];
    /** Pages added per file, in the order of `files`. 0 for a file that was skipped. */
    pageCounts: number[];
}

export const mergePdfFiles = async ({
    files,
    signal,
    onProgress,
}: MergePdfOptions): Promise<MergePdfResult> => {
    throwIfAborted(signal);

    const warnings: MergeWarning[] = [];
    const pageCounts: number[] = [];
    const mergedPdf = await PDFDocument.create();
    const total = files.length;
    let completed = 0;
    let gone: FileGoneError | null = null;

    for (const fileMeta of files) {
        throwIfAborted(signal);
        const pagesBefore = mergedPdf.getPageCount();

        try {
            const pdfBytes = await readChosen(fileMeta.file);
            throwIfAborted(signal);

            const doc = await loadUnprotectedPdf(pdfBytes);
            const indices = doc.getPageIndices();
            if (indices.length === 0) {
                warnings.push({
                    fileName: fileMeta.name,
                    message: 'File has no pages and was skipped.',
                });
            } else {
                const source = openPages(doc);
                source.copyTo(mergedPdf, indices).forEach((page) => {
                    const originalRotation = page.getRotation().angle;
                    page.setRotation(degrees((originalRotation + fileMeta.rotation) % 360));
                    mergedPdf.addPage(page);
                });
                if (source.signed)
                    warnings.push({ fileName: fileMeta.name, message: SIGNATURE_WARNING });
                const loss = source.lossOf(indices);
                if (loss)
                    warnings.push({ fileName: fileMeta.name, message: `${loss} Keep the original file if you still need them.` });
            }
        } catch (error) {
            if (isAbortError(error))
                throw error;
            if (error instanceof FileGoneError)
                gone ??= error;

            warnings.push({
                fileName: fileMeta.name,
                message: error instanceof Error
                    ? error.message
                    : 'Error processing file during merge.',
            });
        } finally {
            pageCounts.push(mergedPdf.getPageCount() - pagesBefore);
            completed += 1;
            onProgress?.({
                completed,
                total,
                currentFileName: fileMeta.name,
                stage: 'merge',
            });
        }
    }

    throwIfAborted(signal);
    if (mergedPdf.getPageCount() === 0)
        throw gone ?? new Error('No pages could be added to the merged document. Check input files.');

    const bytes = await savePdf(mergedPdf);
    throwIfAborted(signal);

    return {
        bytes,
        warnings,
        pageCounts,
    };
};
