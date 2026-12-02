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
import { convertImageFilesToPdf } from '@/service/imageToPdfService';
import { isAbortError } from '@/service/processing';
import {
    createZipBlob,
    estimateZipSizeBytes,
    ZIP_MEMORY_WARNING_THRESHOLD_BYTES,
} from '@/service/zipService';
import type {
    ImageFileMeta,
    ImageFitMode,
    ImagePageMargin,
    ImagePageOrientation,
    ImagePageSize,
} from '@/types/imageToPdf';
import type { ToolSummary } from '@/types/toolResult';

interface UseImageToPdfOptions {
    imageFiles: ImageFileMeta[];
    setIsLoading: Dispatch<SetStateAction<boolean>>;
}

const MAX_PLANNED_SUMMARY_NAMES = 12;

export function useImageToPdf({ imageFiles, setIsLoading }: UseImageToPdfOptions) {
    const { result, setResult, clearResult } = useManagedToolResult();
    const [pageSize, setPageSize] = useState<ImagePageSize>('a4');
    const [orientation, setOrientation] = useState<ImagePageOrientation>('auto');
    const [margin, setMargin] = useState<ImagePageMargin>('small');
    const [fitMode, setFitMode] = useState<ImageFitMode>('contain');
    const [mergeIntoSinglePdf, setMergeIntoSinglePdf] = useState(true);
    const [progressPercent, setProgressPercent] = useState(0);
    const [progressLabel, setProgressLabel] = useState('Idle');

    const abortControllerRef = useRef<AbortController | null>(null);

    const cancelProcessing = useCallback(() => {
        abortControllerRef.current?.abort();
    }, []);

    useEffect(() => {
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

        const modeLabel = mergeIntoSinglePdf
            ? 'Image to PDF (Merged)'
            : 'Image to PDF (Separate)';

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
                    const nextProgress = total > 0
                        ? Math.min(100, Math.round((completed / total) * 100))
                        : 0;
                    setProgressPercent(nextProgress);
                    if (stage === 'prepare') {
                        setProgressLabel(
                            currentFileName
                                ? `Preparing ${currentFileName}`
                                : 'Preparing images...'
                        );
                    } else {
                        setProgressLabel(
                            currentFileName
                                ? `Converting ${currentFileName}`
                                : 'Building PDF...'
                        );
                    }
                },
            });

            if (abortControllerRef.current !== controller)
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
                        filename: 'images_to_pdf.zip',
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

        const modeLabel = mergeIntoSinglePdf
            ? 'Image to PDF (Merged)'
            : 'Image to PDF (Separate)';
        const estimatedSize = imageFiles.reduce((sum, file) => sum + file.size, 0);

        if (mergeIntoSinglePdf) {
            const outputName = imageFiles.length === 1
                ? buildImagePdfFilename(imageFiles[0].name)
                : 'images_to_pdf.pdf';

            return {
                phase: 'planned',
                modeLabel,
                outputCount: 1,
                outputNames: [outputName],
                totalSizeBytes: estimatedSize,
                isEstimatedSize: true,
                zipAvailable: false,
                note: 'Estimated size is based on source images and may differ in PDF output.',
            };
        }

        const allNames = dedupeFilenames(
            imageFiles.map((file) => buildImagePdfFilename(file.name))
        );
        const outputNames = allNames.slice(0, MAX_PLANNED_SUMMARY_NAMES);
        const hiddenOutputNameCount = allNames.length > MAX_PLANNED_SUMMARY_NAMES
            ? allNames.length - MAX_PLANNED_SUMMARY_NAMES
            : undefined;
        const zipAvailable = imageFiles.length > 1;

        return {
            phase: 'planned',
            modeLabel,
            outputCount: imageFiles.length,
            outputNames,
            hiddenOutputNameCount,
            totalSizeBytes: estimatedSize,
            isEstimatedSize: true,
            zipAvailable,
            zipName: zipAvailable ? 'images_to_pdf.zip' : undefined,
            note: 'Estimated size is based on source images and may differ in PDF output.',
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
