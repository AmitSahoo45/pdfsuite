import {
    clip,
    concatTransformationMatrix,
    drawObject,
    endPath,
    PDFDocument,
    popGraphicsState,
    pushGraphicsState,
    rectangle,
    type PDFImage,
    type PDFOperator,
} from 'pdf-lib';

import { FileGoneError } from '@/lib/chosenFile';
import { prepareImageFileForPdf, type PreparedImageFile } from '@/lib/imagePrepare';
import {
    buildImagePdfFilename,
    computeImageDrawMatrix,
    computeImagePagePlacement,
    dedupeFilenames,
    normalizeExifOrientation,
    orientedSize,
} from '@/lib/imageToPdfLayout';
import { savePdf } from '@/lib/savePdf';
import { isAbortError, throwIfAborted } from '@/service/processing';
import type {
    ImageInput,
    ImagePageLayoutOptions,
    ImageToPdfOptions,
    PreparedPdfPage,
} from '@/types/imageToPdf';
import type { ToolProcessingProgress } from '@/types/toolProcessing';

export type { PreparedPdfPage } from '@/types/imageToPdf';

/** One input image. `prepare` runs lazily so only one image is decoded/held at a time. */
export interface ImageToPdfSource {
    name: string;
    rotation: number;
    prepare: () => Promise<PreparedImageFile>;
}

/** A single-page, already prepared image (kept for callers that have the bytes in hand). */
export interface PreparedPdfImage extends PreparedPdfPage {
    name: string;
    rotation: number;
    onEmbedErrorFallback?: () => Promise<PreparedPdfPage>;
}

export interface ImageConvertWarning {
    fileName: string;
    message: string;
}

export interface ImagePdfOutput {
    filename: string;
    mimeType: 'application/pdf';
    bytes: Uint8Array;
}

export interface ImageToPdfResult {
    outputs: ImagePdfOutput[];
    warnings: ImageConvertWarning[];
}

export const MERGED_PDF_FILENAME = 'images.pdf';

const embedPage = (doc: PDFDocument, page: PreparedPdfPage): Promise<PDFImage> => (
    page.format === 'png'
        ? doc.embedPng(page.bytes)
        : doc.embedJpg(page.bytes)
);

/**
 * Embeds right away (embed() deflates PNGs now and drops the decoded pixels) so memory
 * stays flat and the work is spread over the progress steps instead of one long save().
 */
const embedWithFallback = async (
    doc: PDFDocument,
    page: PreparedPdfPage,
    fallback: PreparedImageFile['fallback']
): Promise<{ image: PDFImage; page: PreparedPdfPage }> => {
    try {
        const image = await embedPage(doc, page);
        await image.embed();
        return { image, page };
    } catch (error) {
        if (!fallback)
            throw error;
        const replacement = await fallback();
        const image = await embedPage(doc, replacement);
        await image.embed();
        return { image, page: replacement };
    }
};

const drawImageOnNewPage = (
    doc: PDFDocument,
    image: PDFImage,
    page: PreparedPdfPage,
    rotation: number,
    options: ImagePageLayoutOptions
) => {
    const orientation = normalizeExifOrientation(page.orientation ?? 1);
    const upright = orientedSize(image.width, image.height, orientation);
    const placement = computeImagePagePlacement({
        imageWidth: page.layoutWidth ?? upright.width,
        imageHeight: page.layoutHeight ?? upright.height,
        rotation,
        pageSize: options.pageSize,
        orientation: options.orientation,
        margin: options.margin,
        fitMode: options.fitMode,
    });

    const pdfPage = doc.addPage([placement.pageWidth, placement.pageHeight]);
    const xObject = pdfPage.node.newXObject('Image', image.ref);
    const operators: PDFOperator[] = [pushGraphicsState()];
    if (placement.needsClip) {
        operators.push(
            rectangle(
                placement.contentRect.x,
                placement.contentRect.y,
                placement.contentRect.width,
                placement.contentRect.height
            ),
            clip(),
            endPath()
        );
    }
    operators.push(
        concatTransformationMatrix(...computeImageDrawMatrix(placement, orientation)),
        drawObject(xObject),
        popGraphicsState()
    );
    pdfPage.pushOperators(...operators);
};

/** Adds every page of one source, calling `onPageAdded` after each page. */
const addSourcePages = async (
    doc: PDFDocument,
    source: ImageToPdfSource,
    options: ImagePageLayoutOptions,
    signal: AbortSignal | undefined,
    onPageAdded: () => void
): Promise<void> => {
    const prepared = await source.prepare();
    throwIfAborted(signal);
    for await (const page of prepared.pages) {
        throwIfAborted(signal);
        const embedded = await embedWithFallback(doc, page, prepared.fallback);
        throwIfAborted(signal);
        drawImageOnNewPage(doc, embedded.image, embedded.page, source.rotation, options);
        onPageAdded();
    }
};

const describeFailure = (error: unknown, addedPages: number, fallbackMessage: string): string => {
    const message = error instanceof Error ? error.message : fallbackMessage;
    return addedPages > 0
        ? `Only the first ${addedPages} page(s) could be added. ${message}`
        : message;
};

export interface ConvertImageSourcesOptions {
    sources: ImageToPdfSource[];
    options: ImageToPdfOptions;
    signal?: AbortSignal;
    onProgress?: (progress: ToolProcessingProgress) => void;
}

export const convertImageSourcesToPdf = async ({
    sources,
    options,
    signal,
    onProgress,
}: ConvertImageSourcesOptions): Promise<ImageToPdfResult> => {
    throwIfAborted(signal);

    if (sources.length === 0)
        throw new Error('Add at least one image to convert.');

    const warnings: ImageConvertWarning[] = [];
    const total = sources.length;
    let gone: FileGoneError | null = null;
    const reportStart = (index: number) => onProgress?.({
        completed: index,
        total,
        currentFileName: sources[index].name,
        stage: 'convert',
    });

    if (options.mergeIntoSinglePdf || sources.length === 1) {
        const doc = await PDFDocument.create();
        const succeededNames: string[] = [];

        for (let index = 0; index < sources.length; index++) {
            const source = sources[index];
            throwIfAborted(signal);
            reportStart(index);

            let addedPages = 0;
            try {
                await addSourcePages(doc, source, options, signal, () => { addedPages += 1; });
            } catch (error) {
                if (isAbortError(error))
                    throw error;
                if (error instanceof FileGoneError)
                    gone ??= error;
                warnings.push({
                    fileName: source.name,
                    message: describeFailure(error, addedPages, 'Unable to add image to PDF.'),
                });
            }
            if (addedPages > 0)
                succeededNames.push(source.name);
        }

        throwIfAborted(signal);
        if (doc.getPageCount() === 0)
            throw gone ?? new Error('No images could be converted to PDF. Check the input files.');

        onProgress?.({ completed: total, total, stage: 'save' });
        const bytes = await savePdf(doc);
        throwIfAborted(signal);

        return {
            outputs: [{
                filename: succeededNames.length === 1
                    ? buildImagePdfFilename(succeededNames[0])
                    : MERGED_PDF_FILENAME,
                mimeType: 'application/pdf',
                bytes,
            }],
            warnings,
        };
    }

    const successfulOutputs: Array<{ rawFilename: string; bytes: Uint8Array }> = [];

    for (let index = 0; index < sources.length; index++) {
        const source = sources[index];
        throwIfAborted(signal);
        reportStart(index);

        const doc = await PDFDocument.create();
        let addedPages = 0;
        try {
            await addSourcePages(doc, source, options, signal, () => { addedPages += 1; });
        } catch (error) {
            if (isAbortError(error))
                throw error;
            if (error instanceof FileGoneError)
                gone ??= error;
            warnings.push({
                fileName: source.name,
                message: describeFailure(error, addedPages, 'Unable to convert image to PDF.'),
            });
        }

        if (addedPages > 0) {
            const bytes = await savePdf(doc);
            throwIfAborted(signal);
            successfulOutputs.push({
                rawFilename: buildImagePdfFilename(source.name),
                bytes,
            });
        }
    }

    throwIfAborted(signal);
    if (successfulOutputs.length === 0)
        throw gone ?? new Error('No images could be converted to PDF. Check the input files.');

    onProgress?.({ completed: total, total, stage: 'save' });
    const dedupedNames = dedupeFilenames(successfulOutputs.map((item) => item.rawFilename));
    return {
        outputs: successfulOutputs.map((item, index) => ({
            filename: dedupedNames[index],
            mimeType: 'application/pdf',
            bytes: item.bytes,
        })),
        warnings,
    };
};

async function* onePage(page: PreparedPdfPage): AsyncGenerator<PreparedPdfPage> {
    yield page;
}

export interface ConvertPreparedImagesOptions extends Omit<ConvertImageSourcesOptions, 'sources'> {
    images: PreparedPdfImage[];
}

export const convertPreparedImagesToPdf = ({
    images,
    ...rest
}: ConvertPreparedImagesOptions): Promise<ImageToPdfResult> =>
    convertImageSourcesToPdf({
        ...rest,
        sources: images.map(({ name, rotation, onEmbedErrorFallback, ...page }) => ({
            name,
            rotation,
            prepare: async () => ({ pages: onePage(page), fallback: onEmbedErrorFallback }),
        })),
    });

export interface ConvertImageFilesOptions extends Omit<ConvertImageSourcesOptions, 'sources'> {
    files: ImageInput[];
}

export const convertImageFilesToPdf = ({
    files,
    ...rest
}: ConvertImageFilesOptions): Promise<ImageToPdfResult> =>
    convertImageSourcesToPdf({
        ...rest,
        sources: files.map((item) => ({
            name: item.name,
            rotation: item.rotation,
            prepare: () => prepareImageFileForPdf(item.file),
        })),
    });
