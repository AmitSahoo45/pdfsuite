'use client';

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type Dispatch,
    type SetStateAction,
} from 'react';
import toast from 'react-hot-toast';

import { useManagedToolResult } from '@/hook/useManagedToolResult';
import { createBlobUrlFromBytes } from '@/lib/blobUrls';
import { buildImagePdfFilename, dedupeFilenames } from '@/lib/imageToPdfLayout';
import { summarizeToolResult } from '@/lib/toolSummary';
import { convertImageFilesToPdf, MERGED_PDF_FILENAME } from '@/service/imageToPdfService';
import { isAbortError } from '@/service/processing';
import {
    createZipBlob,
    estimateZipSizeBytes,
    ZIP_MEMORY_WARNING_THRESHOLD_BYTES,
} from '@/service/zipService';
import {
    DEFAULT_IMAGE_TO_PDF_OPTIONS,
    type ImageFileMeta,
    type ImageFitMode,
    type ImagePageMargin,
    type ImagePageOrientation,
    type ImagePageSize,
} from '@/types/imageToPdf';
import type { ToolSummary } from '@/types/toolResult';

interface UseImageToPdfOptions {
    imageFiles: ImageFileMeta[];
    setIsLoading: Dispatch<SetStateAction<boolean>>;
}

const MAX_PLANNED_SUMMARY_NAMES = 12;
const ZIP_FILENAME = 'images_to_pdf.zip';
const TOOL_LABEL = 'JPG to PDF';

const buildModeLabel = (imageCount: number, merge: boolean) => {
    if (imageCount < 2)
        return TOOL_LABEL;
    return merge ? `${TOOL_LABEL} (Merged)` : `${TOOL_LABEL} (Separate)`;
};

export function useImageToPdf({ imageFiles, setIsLoading }: UseImageToPdfOptions) {
    const { result, setResult, clearResult } = useManagedToolResult();
    const [pageSize, setPageSize] = useState<ImagePageSize>(DEFAULT_IMAGE_TO_PDF_OPTIONS.pageSize);
    const [orientation, setOrientation] = useState<ImagePageOrientation>(DEFAULT_IMAGE_TO_PDF_OPTIONS.orientation);
    const [margin, setMargin] = useState<ImagePageMargin>(DEFAULT_IMAGE_TO_PDF_OPTIONS.margin);
    const [fitMode, setFitMode] = useState<ImageFitMode>(DEFAULT_IMAGE_TO_PDF_OPTIONS.fitMode);
    const [mergeIntoSinglePdf, setMergeIntoSinglePdf] = useState(DEFAULT_IMAGE_TO_PDF_OPTIONS.mergeIntoSinglePdf);
    const [progressPercent, setProgressPercent] = useState(0);
    const [progressLabel, setProgressLabel] = useState('Idle');

    const abortControllerRef = useRef<AbortController | null>(null);

    const cancelProcessing = useCallback(() => {
        abortControllerRef.current?.abort();
    }, []);

    // Any change to images, order, rotation or options makes a finished or running
    // conversion stale: drop the result and stop a run so an outdated PDF is never offered.
    useEffect(() => {
        abortControllerRef.current?.abort();
        clearResult();
    }, [
        clearResult,
        fitMode,
        imageFiles,
        margin,
        mergeIntoSinglePdf,
        orientation,
        pageSize,
    ]);

    useEffect(() => {
        return () => {
            abortControllerRef.current?.abort();
            abortControllerRef.current = null;
        };
    }, []);

    const handleConvertImages = useCallback(async () => {
        if (imageFiles.length === 0) {
            toast.error('Add at least one image to convert.');
            return;
        }

        abortControllerRef.current?.abort();
        const controller = new AbortController();
        abortControllerRef.current = controller;

        setIsLoading(true);
        setProgressPercent(0);
        setProgressLabel('Preparing images...');
        clearResult();

        const modeLabel = buildModeLabel(imageFiles.length, mergeIntoSinglePdf);

        try {
            const converted = await convertImageFilesToPdf({
                files: imageFiles,
                options: {
                    pageSize,
                    orientation,
                    margin,
                    fitMode,
                    mergeIntoSinglePdf,
                },
                signal: controller.signal,
                onProgress: ({ completed, total, currentFileName, stage }) => {
                    if (abortControllerRef.current !== controller)
                        return;
                    setProgressPercent(total > 0 ? Math.min(99, Math.round((completed / total) * 100)) : 0);
                    if (stage === 'save')
                        setProgressLabel('Saving PDF...');
                    else
                        setProgressLabel(`Converting ${currentFileName ?? 'image'} (${completed + 1}/${total})`);
                },
            });

            // Inputs changed (or the user cancelled) while converting: never publish a stale PDF.
            if (controller.signal.aborted || abortControllerRef.current !== controller)
                return;

            converted.warnings.forEach((warning) => {
                toast.error(`${warning.fileName}: ${warning.message}`);
            });

            if (converted.outputs.length === 1) {
                const output = converted.outputs[0];
                const blobInfo = createBlobUrlFromBytes(output.bytes, output.mimeType);
                setResult({
                    kind: 'single',
                    modeLabel,
                    file: {
                        url: blobInfo.url,
                        filename: output.filename,
                        mimeType: output.mimeType,
                        sizeBytes: blobInfo.sizeBytes,
                    },
                });
            } else {
                const files = converted.outputs.map((output) => {
                    const blobInfo = createBlobUrlFromBytes(output.bytes, output.mimeType);
                    return {
                        url: blobInfo.url,
                        filename: output.filename,
                        mimeType: output.mimeType,
                        sizeBytes: blobInfo.sizeBytes,
                    };
                });

                const zipEntries = converted.outputs.map((output) => ({
                    filename: output.filename,
                    data: output.bytes,
                }));
                if (estimateZipSizeBytes(zipEntries) >= ZIP_MEMORY_WARNING_THRESHOLD_BYTES)
                    toast('Large ZIP archive (>80MB). Creating ZIP in browser memory may be slow.');

                const zipBlob = createZipBlob(zipEntries);
                const zipUrl = URL.createObjectURL(zipBlob);
                setResult({
                    kind: 'multi',
                    modeLabel,
                    files,
                    zipFile: {
                        url: zipUrl,
                        filename: ZIP_FILENAME,
                        mimeType: 'application/zip',
                        sizeBytes: zipBlob.size,
                    },
                });
            }

            setProgressPercent(100);
            setProgressLabel('Conversion completed');
            toast.success('Images converted to PDF!');
        } catch (error) {
            if (isAbortError(error) || controller.signal.aborted) {
                if (abortControllerRef.current === controller)
                    toast('Conversion cancelled.');
                return;
            }

            console.error('Error converting images to PDF:', error);
            toast.error(
                `Conversion failed: ${error instanceof Error ? error.message : String(error)}`
            );
            setResult(null);
        } finally {
            if (abortControllerRef.current === controller) {
                abortControllerRef.current = null;
                setIsLoading(false);
            }
        }
    }, [
        clearResult,
        fitMode,
        imageFiles,
        margin,
        mergeIntoSinglePdf,
        orientation,
        pageSize,
        setIsLoading,
        setResult,
    ]);

    const summary = useMemo<ToolSummary | null>(() => {
        if (result)
            return summarizeToolResult(result);

        if (imageFiles.length === 0)
            return null;

        const merge = mergeIntoSinglePdf || imageFiles.length < 2;
        const modeLabel = buildModeLabel(imageFiles.length, mergeIntoSinglePdf);
        const estimatedSize = imageFiles.reduce((sum, file) => sum + file.size, 0);
        const note = 'Estimated size is based on source images and may differ in PDF output.';

        if (merge) {
            return {
                phase: 'planned',
                modeLabel,
                outputCount: 1,
                outputNames: [
                    imageFiles.length === 1
                        ? buildImagePdfFilename(imageFiles[0].name)
                        : MERGED_PDF_FILENAME,
                ],
                totalSizeBytes: estimatedSize,
                isEstimatedSize: true,
                zipAvailable: false,
                note,
            };
        }

        const allNames = dedupeFilenames(
            imageFiles.map((file) => buildImagePdfFilename(file.name))
        );
        const outputNames = allNames.slice(0, MAX_PLANNED_SUMMARY_NAMES);
        const hiddenOutputNameCount = allNames.length > MAX_PLANNED_SUMMARY_NAMES
            ? allNames.length - MAX_PLANNED_SUMMARY_NAMES
            : undefined;

        return {
            phase: 'planned',
            modeLabel,
            outputCount: imageFiles.length,
            outputNames,
            hiddenOutputNameCount,
            totalSizeBytes: estimatedSize,
            isEstimatedSize: true,
            zipAvailable: true,
            zipName: ZIP_FILENAME,
            note,
        };
    }, [imageFiles, mergeIntoSinglePdf, result]);

    return {
        pageSize,
        setPageSize,
        orientation,
        setOrientation,
        margin,
        setMargin,
        fitMode,
        setFitMode,
        mergeIntoSinglePdf,
        setMergeIntoSinglePdf,
        result,
        summary,
        progressPercent,
        progressLabel,
        cancelProcessing,
        handleConvertImages,
    };
}
