import {
    clip,
    degrees,
    endPath,
    PDFDocument,
    popGraphicsState,
    pushGraphicsState,
    rectangle,
    type PDFImage,
} from 'pdf-lib';

import { prepareImageForPdf, transcodeImageViaCanvas } from '@/lib/imagePrepare';
import {
    buildImagePdfFilename,
    computeImagePagePlacement,
    dedupeFilenames,
} from '@/lib/imageToPdfLayout';
import { isAbortError, throwIfAborted } from '@/service/processing';
import type { ImageFileMeta, ImageToPdfOptions } from '@/types/imageToPdf';
import type { ToolProcessingProgress } from '@/types/toolProcessing';

export interface PreparedPdfImage {
    name: string;
    format: 'jpeg' | 'png';
    bytes: Uint8Array;
    rotation: number;
    onEmbedErrorFallback?: () => Promise<{ format: 'jpeg' | 'png'; bytes: Uint8Array }>;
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

const embedPreparedImage = async (
    doc: PDFDocument,
    image: Pick<PreparedPdfImage, 'format' | 'bytes'>
): Promise<PDFImage> => (
    image.format === 'png'
        ? doc.embedPng(image.bytes)
        : doc.embedJpg(image.bytes)
);

const embedWithFallback = async (
    doc: PDFDocument,
    image: PreparedPdfImage
): Promise<PDFImage> => {
    try {
        return await embedPreparedImage(doc, image);
    } catch (error) {
        if (!image.onEmbedErrorFallback)
            throw error;
        const transcoded = await image.onEmbedErrorFallback();
        return embedPreparedImage(doc, transcoded);
    }
};

const drawImageOnNewPage = (
    doc: PDFDocument,
    embedded: PDFImage,
    rotation: number,
    options: ImageToPdfOptions
) => {
    const placement = computeImagePagePlacement({
        imageWidth: embedded.width,
        imageHeight: embedded.height,
        rotation,
        pageSize: options.pageSize,
        orientation: options.orientation,
        margin: options.margin,
        fitMode: options.fitMode,
    });

    const page = doc.addPage([placement.pageWidth, placement.pageHeight]);
    if (placement.needsClip) {
        page.pushOperators(
            pushGraphicsState(),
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

    page.drawImage(embedded, {
        x: placement.draw.x,
        y: placement.draw.y,
        width: placement.draw.width,
        height: placement.draw.height,
        rotate: degrees(placement.draw.rotateDeg),
    });

    if (placement.needsClip)
        page.pushOperators(popGraphicsState());
};

export interface ConvertPreparedImagesOptions {
    images: PreparedPdfImage[];
    options: ImageToPdfOptions;
    signal?: AbortSignal;
    onProgress?: (progress: ToolProcessingProgress) => void;
}

export const convertPreparedImagesToPdf = async ({
    images,
    options,
    signal,
    onProgress,
}: ConvertPreparedImagesOptions): Promise<ImageToPdfResult> => {
    throwIfAborted(signal);

    if (images.length === 0)
        throw new Error('Add at least one image to convert.');

    const warnings: ImageConvertWarning[] = [];
    const total = images.length;

    if (options.mergeIntoSinglePdf) {
        const doc = await PDFDocument.create();
        const succeededNames: string[] = [];

        for (let index = 0; index < images.length; index++) {
            const image = images[index];
            throwIfAborted(signal);

            try {
                const embedded = await embedWithFallback(doc, image);
                throwIfAborted(signal);
                drawImageOnNewPage(doc, embedded, image.rotation, options);
                succeededNames.push(image.name);
            } catch (error) {
                if (isAbortError(error))
                    throw error;
                warnings.push({
                    fileName: image.name,
                    message: error instanceof Error ? error.message : 'Unable to add image to PDF.',
                });
            } finally {
                onProgress?.({
                    completed: index + 1,
                    total,
                    currentFileName: image.name,
                    stage: 'convert',
                });
            }
        }

        throwIfAborted(signal);
        if (doc.getPageCount() === 0)
            throw new Error('No images could be converted to PDF. Check the input files.');

        const bytes = await doc.save();
        throwIfAborted(signal);

        const filename = succeededNames.length === 1
            ? buildImagePdfFilename(succeededNames[0])
            : 'images_to_pdf.pdf';

        return {
            outputs: [{
                filename,
                mimeType: 'application/pdf',
                bytes,
            }],
            warnings,
        };
    }

    const successfulOutputs: Array<{ rawFilename: string; bytes: Uint8Array }> = [];

    for (let index = 0; index < images.length; index++) {
        const image = images[index];
        throwIfAborted(signal);

        try {
            const doc = await PDFDocument.create();
            const embedded = await embedWithFallback(doc, image);
            throwIfAborted(signal);
            drawImageOnNewPage(doc, embedded, image.rotation, options);
            const bytes = await doc.save();
            throwIfAborted(signal);

            successfulOutputs.push({
                rawFilename: buildImagePdfFilename(image.name),
                bytes,
            });
        } catch (error) {
            if (isAbortError(error))
                throw error;
            warnings.push({
                fileName: image.name,
                message: error instanceof Error ? error.message : 'Unable to convert image to PDF.',
            });
        } finally {
            onProgress?.({
                completed: index + 1,
                total,
                currentFileName: image.name,
                stage: 'convert',
            });
        }
    }

    throwIfAborted(signal);
    if (successfulOutputs.length === 0)
        throw new Error('No images could be converted to PDF. Check the input files.');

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

export interface ConvertImageFilesOptions {
    files: ImageFileMeta[];
    options: ImageToPdfOptions;
    signal?: AbortSignal;
    onProgress?: (progress: ToolProcessingProgress) => void;
}

export const convertImageFilesToPdf = async ({
    files,
    options,
    signal,
    onProgress,
}: ConvertImageFilesOptions): Promise<ImageToPdfResult> => {
    throwIfAborted(signal);

    const prepared: PreparedPdfImage[] = [];
    const warnings: ImageConvertWarning[] = [];
    const total = files.length;

    for (let index = 0; index < files.length; index++) {
        const item = files[index];
        throwIfAborted(signal);

        try {
            const data = await prepareImageForPdf(item.file);
            throwIfAborted(signal);
            prepared.push({
                name: item.name,
                format: data.format,
                bytes: data.bytes,
                rotation: item.rotation,
                onEmbedErrorFallback: () => transcodeImageViaCanvas(item.file, 'image/png'),
            });
        } catch (error) {
            if (isAbortError(error))
                throw error;
            warnings.push({
                fileName: item.name,
                message: error instanceof Error ? error.message : 'Unable to read image.',
            });
        } finally {
            onProgress?.({
                completed: index + 1,
                total: total * 2,
                currentFileName: item.name,
                stage: 'prepare',
            });
        }
    }

    if (prepared.length === 0)
        throw new Error('No images could be read. Check the input files.');

    const converted = await convertPreparedImagesToPdf({
        images: prepared,
        options,
        signal,
        onProgress: ({ completed, total: convertTotal, currentFileName }) => {
            onProgress?.({
                completed: total + completed,
                total: total + convertTotal,
                currentFileName,
                stage: 'convert',
            });
        },
    });

    return {
        outputs: converted.outputs,
        warnings: [...warnings, ...converted.warnings],
    };
};
