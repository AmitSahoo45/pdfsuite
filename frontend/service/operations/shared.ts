import { PDFDocument, type PDFPage } from 'pdf-lib';

import { getPdfBaseName, expandRangesToPageIndices, parsePageRanges } from '@/lib/splitUtils';
import { isAbortError, throwIfAborted } from '@/service/processing';
import type { PageLayout } from '@/types/editOverlay';
import type { OperationContext, OperationFile, OperationOutput, OperationResult } from '@/types/operation';

export const PDF_MIME = 'application/pdf';

export const readBytes = async (file: OperationFile): Promise<Uint8Array> => new Uint8Array(await file.blob.arrayBuffer());

export const baseNameOf = (filename: string): string =>
    getPdfBaseName(filename).replace(/\.[a-z0-9]{1,5}$/i, '') || 'document';

export const pdfOutput = (sourceName: string, suffix: string, bytes: Uint8Array): OperationOutput => ({
    filename: `${baseNameOf(sourceName)}${suffix ? `-${suffix}` : ''}.pdf`,
    mimeType: PDF_MIME,
    bytes,
});

export const messageOf = (error: unknown, fallback = 'This file could not be processed.'): string =>
    error instanceof Error && error.message ? error.message : fallback;

/** Two files with the same name would overwrite each other in a ZIP or a download folder. */
export const uniqueNames = (outputs: OperationOutput[]): OperationOutput[] => {
    const taken = new Set<string>();
    return outputs.map((output) => {
        const dot = output.filename.lastIndexOf('.');
        const stem = dot > 0 ? output.filename.slice(0, dot) : output.filename;
        const extension = dot > 0 ? output.filename.slice(dot) : '';
        let filename = output.filename;
        for (let copy = 2; taken.has(filename.toLowerCase()); copy += 1) filename = `${stem} (${copy})${extension}`;
        taken.add(filename.toLowerCase());
        return filename === output.filename ? output : { ...output, filename };
    });
};

/**
 * Runs `work` on each file. A file that fails becomes a warning, so one bad file does not lose the
 * others; when every file fails, the first reason is thrown.
 */
export const eachFile = async (
    files: OperationFile[],
    { signal, onProgress }: OperationContext,
    verb: string,
    work: (file: OperationFile, index: number, report: (fraction: number, detail?: string) => void) => Promise<OperationOutput | OperationOutput[]>,
): Promise<Required<Pick<OperationResult, 'outputs' | 'warnings'>>> => {
    const outputs: OperationOutput[] = [];
    const warnings: string[] = [];
    let failure: unknown = null;

    for (let index = 0; index < files.length; index += 1) {
        throwIfAborted(signal);
        const file = files[index];
        const report = (fraction: number, detail?: string) => onProgress({
            label: detail ?? `${verb} ${file.name}`,
            fraction: (index + Math.min(1, Math.max(0, fraction))) / files.length,
        });
        report(0);
        try {
            const made = await work(file, index, report);
            outputs.push(...(Array.isArray(made) ? made : [made]));
        } catch (error) {
            if (isAbortError(error)) throw error;
            failure ??= error;
            warnings.push(files.length > 1 ? `${file.name}: ${messageOf(error)}` : messageOf(error));
        }
    }

    throwIfAborted(signal);
    if (outputs.length === 0) throw failure ?? new Error('Nothing was produced. Check the files and try again.');
    return { outputs: uniqueNames(outputs), warnings };
};

/** "" means every page. Throws a readable error for a bad range. */
export const pagesFromRange = (range: string, pageCount: number): number[] => {
    if (!range.trim()) return Array.from({ length: pageCount }, (_, index) => index);
    const parsed = parsePageRanges(range, pageCount);
    if (!parsed.ok) throw new Error(parsed.error);
    return expandRangesToPageIndices(parsed.ranges, { dedupe: true });
};

/** The box a viewer shows: the crop box, limited to the media box. */
export const visibleBox = (page: PDFPage): { x: number; y: number; width: number; height: number } => {
    const media = page.getMediaBox();
    const crop = page.getCropBox();
    const x = Math.max(media.x, crop.x);
    const y = Math.max(media.y, crop.y);
    const right = Math.min(media.x + media.width, crop.x + crop.width);
    const top = Math.min(media.y + media.height, crop.y + crop.height);
    return right > x && top > y ? { x, y, width: right - x, height: top - y } : media;
};

export const pageRotation = (page: PDFPage): number => ((page.getRotation().angle % 360) + 360) % 360;

/** Page geometry in the form the overlay engine wants, read with pdf-lib. */
export const pageLayoutsOf = (doc: PDFDocument): PageLayout[] =>
    doc.getPages().map((page, pageIndex) => {
        const box = visibleBox(page);
        const rotation = pageRotation(page);
        const sideways = rotation % 180 !== 0;
        return {
            pageIndex,
            width: sideways ? box.height : box.width,
            height: sideways ? box.width : box.height,
            rotation,
            viewBox: [box.x, box.y, box.x + box.width, box.y + box.height],
            userUnit: 1,
        };
    });
