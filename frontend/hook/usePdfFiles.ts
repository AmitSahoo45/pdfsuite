'use client';
import { useCallback, useState, useMemo, useEffect, useRef } from 'react';
import { toast } from 'react-hot-toast';
import { useDropzone, FileRejection, type DropzoneState } from 'react-dropzone';
import {
    KeyboardSensor, PointerSensor,
    TouchSensor, useSensor, useSensors, DragEndEvent
} from '@dnd-kit/core';
import {
    arrayMove, sortableKeyboardCoordinates
} from '@dnd-kit/sortable';

import { MAX_FILES, MAX_FILE_SIZE_MB } from '@/constants';
import { FileMetaSchema, type FileMeta } from '@/hook/fileMeta';
import {
    generatePdfPreview,
    cleanupPdfPreviewWorker,
    FALLBACK_PREVIEW_URL,
} from '@/service/pdfPreviewService';
import { revokeBlobUrl } from '@/lib/blobUrls';
import { debounce, uuid } from '@/lib/utils';

export interface UsePdfFilesOptions {
    maxFiles?: number;
    maxFileSizeMB?: number;
    multiple?: boolean;
    /** Refuse protected (encrypted) PDFs up front. For tools that rewrite the file in the browser. */
    rejectProtected?: boolean;
}

export type PdfDropzone = Pick<
    DropzoneState,
    'getRootProps' | 'getInputProps' | 'open' | 'isDragActive'
>;

export type PdfDndSensors = ReturnType<typeof useSensors>;

export function usePdfFiles(options?: UsePdfFilesOptions) {
    const maxFiles = options?.maxFiles ?? MAX_FILES;
    const maxFileSizeMB = options?.maxFileSizeMB ?? MAX_FILE_SIZE_MB;
    const multiple = options?.multiple ?? true;
    const rejectProtected = options?.rejectProtected ?? false;

    const [pdfFiles, setPdfFiles] = useState<Array<FileMeta>>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isGeneratingPreviews, setIsGeneratingPreviews] = useState(false);
    const [sortingOrder, setSortingOrder] = useState<boolean | null>(null);
    const pdfFilesRef = useRef<Array<FileMeta>>([]);
    const pendingPreviewSlotsRef = useRef(0);
    const sortingOrderRef = useRef<boolean | null>(null);

    useEffect(() => {
        pdfFilesRef.current = pdfFiles;
    }, [pdfFiles]);

    useEffect(() => {
        sortingOrderRef.current = sortingOrder;
    }, [sortingOrder]);

    useEffect(() => {
        return () => { cleanupPdfPreviewWorker(); };
    }, []);

    // ── DnD sensors ──────────────────────────────────────────────────────
    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: { distance: 5 },
        }),
        useSensor(TouchSensor, {
            activationConstraint: { delay: 150, tolerance: 5 },
        }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    );

    // ── Drag end ─────────────────────────────────────────────────────────
    const handleDragEnd = useCallback((event: DragEndEvent) => {
        const { active, over } = event;
        if (over && active.id !== over.id) {
            setPdfFiles((items) => {
                const oldIndex = items.findIndex((item) => item.id === active.id);
                const newIndex = items.findIndex((item) => item.id === over.id);
                return arrayMove(items, oldIndex, newIndex);
            });
            setSortingOrder(null);
        }
    }, []);

    // ── Add files (shared across all tools) ──────────────────────────────
    const addFiles = useCallback(
        async (files: File[]) => {
            if (!files || files.length === 0) return;

            const currentCount = pdfFilesRef.current.length;
            const availableSlots = Math.max(
                0,
                maxFiles - currentCount - pendingPreviewSlotsRef.current
            );

            if (availableSlots <= 0) {
                toast.error(
                    `You can only add ${maxFiles} files in total. Please remove some files first.`
                );
                return;
            }

            let incomingFiles = files;
            if (incomingFiles.length > availableSlots) {
                toast.error(
                    `You can only add ${maxFiles} files in total. Please remove some files first.`
                );
                incomingFiles = incomingFiles.slice(0, availableSlots);
            }

            if (incomingFiles.length === 0) return;

            pendingPreviewSlotsRef.current += incomingFiles.length;
            setIsGeneratingPreviews(true);

            try {
                const [
                    { PDFDocument },
                    { isProtectedPdfError, loadUnprotectedPdf, protectedPdfMessage },
                ] = await Promise.all([
                    import('pdf-lib'),
                    import('@/lib/pdfEncryption'),
                ]);
                const newMetas: FileMeta[] = [];

                for (const file of incomingFiles) {
                    try {
                        let pdfDoc;
                        try {
                            const buffer = await file.arrayBuffer();
                            pdfDoc = rejectProtected
                                ? await loadUnprotectedPdf(buffer)
                                : await PDFDocument.load(buffer, { ignoreEncryption: true });
                        } catch (err) {
                            if (isProtectedPdfError(err)) {
                                toast.error(protectedPdfMessage(file.name));
                                continue;
                            }
                            console.error(`Failed loading PDF ${file.name}:`, err);
                            toast.error(`Couldn't load ${file.name}. Is it a valid PDF?`);
                            continue;
                        }

                        const pages = pdfDoc.getPageCount();
                        if (pages === 0) {
                            toast.error(`${file.name} has no pages. Skipping.`);
                            continue;
                        }

                        let previewUrl: string;
                        try {
                            previewUrl = await generatePdfPreview(file);
                        } catch (err) {
                            console.error(`Preview failed for ${file.name}:`, err);
                            previewUrl = FALLBACK_PREVIEW_URL;
                            toast.error(`Couldn't generate preview for ${file.name}. Using placeholder.`);
                        }

                        const meta: Omit<FileMeta, 'id'> = {
                            file,
                            name: file.name,
                            size: file.size,
                            pages,
                            rotation: 0,
                            previewImageUrl: previewUrl,
                        };
                        const validatedMeta = FileMetaSchema.omit({ id: true }).parse(meta);
                        newMetas.push({ ...validatedMeta, id: uuid(), file });
                    } catch (err) {
                        console.log(`Failed to process ${file.name}:`, err);
                        toast.error(`Failed processing ${file.name}. Try re-uploading.`);
                        continue;
                    }
                }

                setPdfFiles((prev) => {
                    const next = [...prev, ...newMetas].slice(0, maxFiles);
                    pdfFilesRef.current = next;
                    return next;
                });
            } finally {
                pendingPreviewSlotsRef.current = Math.max(
                    0,
                    pendingPreviewSlotsRef.current - incomingFiles.length
                );
                if (pendingPreviewSlotsRef.current === 0)
                    setIsGeneratingPreviews(false);
            }
        },
        [maxFiles, rejectProtected]
    );

    // ── Drop rejection handler ───────────────────────────────────────────
    const onDropRejected = useCallback(
        (fileRejections: FileRejection[]) => {
            console.warn('Rejected files:', fileRejections);
            fileRejections.forEach(({ file, errors }) => {
                errors.forEach(({ code, message }) => {
                    let userMessage = message;
                    if (code === 'file-too-large')
                        userMessage = `${file.name} is too large. Maximum size is ${maxFileSizeMB}MB.`;
                    else if (code === 'too-many-files')
                        userMessage = `Cannot add ${file.name}. Maximum number of files (${maxFiles}) reached.`;
                    else if (code === 'file-invalid-type')
                        userMessage = `${file.name} is not a valid PDF file.`;
                    toast.error(userMessage);
                });
            });
        },
        [maxFiles, maxFileSizeMB]
    );

    // ── Dropzone config ──────────────────────────────────────────────────
    const dropzone = useDropzone({
        onDrop: addFiles,
        accept: { 'application/pdf': ['.pdf'] },
        multiple,
        maxFiles,
        maxSize: maxFileSizeMB * 1024 * 1024,
        onDropRejected,
        noClick: true,
        noKeyboard: true,
        disabled: isLoading || isGeneratingPreviews,
    });

    // ── Rotate ───────────────────────────────────────────────────────────
    const handleRotate = useMemo(
        () =>
            debounce((id: string) => {
                setPdfFiles((prev) =>
                    prev.map((f) =>
                        f.id === id ? { ...f, rotation: (f.rotation + 90) % 360 } : f
                    )
                );
            }, 150),
        []
    );

    // ── Remove single file ───────────────────────────────────────────────
    const handleRemoveFile = useCallback((id: string) => {
        setPdfFiles((prevFiles) => {
            const fileToRemove = prevFiles.find((f) => f.id === id);
            revokeBlobUrl(fileToRemove?.previewImageUrl);
            const next = prevFiles.filter((p) => p.id !== id);
            pdfFilesRef.current = next;
            return next;
        });
        setSortingOrder(null);
    }, []);

    // ── Clear all files ──────────────────────────────────────────────────
    const handleClearFiles = useCallback(() => {
        pdfFilesRef.current.forEach((f) => {
            revokeBlobUrl(f.previewImageUrl);
        });
        pdfFilesRef.current = [];
        pendingPreviewSlotsRef.current = 0;
        setPdfFiles([]);
        setSortingOrder(null);
    }, []);

    const replaceFiles = useCallback(async (files: File[]) => {
        handleClearFiles();
        await addFiles(files);
    }, [addFiles, handleClearFiles]);

    // ── Sort by name ─────────────────────────────────────────────────────
    const handleSortByName = useMemo(
        () =>
            debounce(() => {
                const nextOrder = !sortingOrderRef.current;
                sortingOrderRef.current = nextOrder;
                setSortingOrder(nextOrder);
                setPdfFiles((prev) =>
                    [...prev].sort((a, b) =>
                        nextOrder
                            ? a.name.localeCompare(b.name)
                            : b.name.localeCompare(a.name)
                    )
                );
            }, 200),
        []
    );

    const buttonsDisabled = isLoading || isGeneratingPreviews;

    return {
        // State
        pdfFiles,
        setPdfFiles,
        isLoading,
        setIsLoading,
        isGeneratingPreviews,
        sortingOrder,

        // DnD
        sensors,
        handleDragEnd,

        // Dropzone (spread-ready)
        dropzone,

        // File operations
        handleRotate,
        handleRemoveFile,
        handleClearFiles,
        replaceFiles,
        addFiles,
        handleSortByName,

        // Derived
        buttonsDisabled,
        fileLimits: { maxFiles, maxFileSizeMB },
    };
}
