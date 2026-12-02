'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useDropzone, type FileRejection } from 'react-dropzone';
import {
    KeyboardSensor,
    MouseSensor,
    TouchSensor,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';

import { revokeBlobUrl } from '@/lib/blobUrls';
import { loadImagePreview } from '@/lib/imagePrepare';
import { compareFileNames } from '@/lib/imageToPdfLayout';
import { uuid } from '@/lib/utils';
import {
    ACCEPTED_IMAGE_FORMATS_LABEL,
    ACCEPTED_IMAGE_TYPES,
    IMAGE_TO_PDF_MAX_FILES,
    IMAGE_TO_PDF_MAX_FILE_SIZE_MB,
    type ImageFileMeta,
} from '@/types/imageToPdf';

export interface UseImageFilesOptions {
    maxFiles?: number;
    maxFileSizeMB?: number;
}

const summarizeNames = (names: string[]) => (
    names.length <= 3
        ? names.join(', ')
        : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
);

export function useImageFiles(options?: UseImageFilesOptions) {
    const maxFiles = options?.maxFiles ?? IMAGE_TO_PDF_MAX_FILES;
    const maxFileSizeMB = options?.maxFileSizeMB ?? IMAGE_TO_PDF_MAX_FILE_SIZE_MB;

    const [imageFiles, setImageFiles] = useState<ImageFileMeta[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isGeneratingPreviews, setIsGeneratingPreviews] = useState(false);
    const [sortingOrder, setSortingOrder] = useState<boolean | null>(null);

    const imageFilesRef = useRef<ImageFileMeta[]>([]);
    const pendingSlotsRef = useRef(0);
    const sortingOrderRef = useRef<boolean | null>(null);
    const unmountedRef = useRef(false);
    const isLoadingRef = useRef(false);

    useEffect(() => {
        imageFilesRef.current = imageFiles;
    }, [imageFiles]);

    useEffect(() => {
        sortingOrderRef.current = sortingOrder;
    }, [sortingOrder]);

    useEffect(() => {
        isLoadingRef.current = isLoading;
    }, [isLoading]);

    useEffect(() => {
        unmountedRef.current = false;
        return () => {
            unmountedRef.current = true;
            imageFilesRef.current.forEach((file) => {
                revokeBlobUrl(file.previewImageUrl);
            });
            imageFilesRef.current = [];
        };
    }, []);

    // Mouse + delayed touch (instead of PointerSensor) so a swipe on the card grid scrolls the page.
    const sensors = useSensors(
        useSensor(MouseSensor, {
            activationConstraint: { distance: 5 },
        }),
        useSensor(TouchSensor, {
            activationConstraint: { delay: 200, tolerance: 8 },
        }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    );

    const handleDragEnd = useCallback((event: DragEndEvent) => {
        const { active, over } = event;
        if (over && active.id !== over.id) {
            setImageFiles((items) => {
                const oldIndex = items.findIndex((item) => item.id === active.id);
                const newIndex = items.findIndex((item) => item.id === over.id);
                if (oldIndex < 0 || newIndex < 0)
                    return items;
                return arrayMove(items, oldIndex, newIndex);
            });
            setSortingOrder(null);
        }
    }, []);

    const addFiles = useCallback(
        async (files: File[]) => {
            if (!files || files.length === 0)
                return;

            const currentCount = imageFilesRef.current.length;
            const availableSlots = Math.max(
                0,
                maxFiles - currentCount - pendingSlotsRef.current
            );

            if (availableSlots <= 0) {
                toast.error(
                    `You can only add ${maxFiles} images in total. Please remove some images first.`
                );
                return;
            }

            let incomingFiles = files;
            if (incomingFiles.length > availableSlots) {
                toast.error(
                    `Only ${availableSlots} more image${availableSlots === 1 ? '' : 's'} can be added (maximum ${maxFiles}). The rest were skipped.`
                );
                incomingFiles = incomingFiles.slice(0, availableSlots);
            }

            pendingSlotsRef.current += incomingFiles.length;
            setIsGeneratingPreviews(true);

            try {
                const newMetas: ImageFileMeta[] = [];

                for (const file of incomingFiles) {
                    try {
                        const loaded = await loadImagePreview(file);
                        if (unmountedRef.current) {
                            revokeBlobUrl(loaded.previewUrl);
                            continue;
                        }

                        newMetas.push({
                            id: uuid(),
                            file,
                            name: file.name,
                            size: file.size,
                            pages: loaded.pages,
                            rotation: 0,
                            previewImageUrl: loaded.previewUrl,
                            width: loaded.width,
                            height: loaded.height,
                            mimeType: loaded.mimeType,
                        });
                    } catch (error) {
                        toast.error(
                            error instanceof Error
                                ? error.message
                                : `Couldn't read ${file.name}. Is it a valid image?`
                        );
                    }
                }

                if (unmountedRef.current) {
                    newMetas.forEach((meta) => revokeBlobUrl(meta.previewImageUrl));
                    return;
                }

                if (newMetas.length > 0) {
                    setImageFiles((prev) => {
                        const next = [...prev, ...newMetas].slice(0, maxFiles);
                        if (next.length < prev.length + newMetas.length) {
                            newMetas.slice(next.length - prev.length).forEach((meta) => {
                                revokeBlobUrl(meta.previewImageUrl);
                            });
                        }
                        imageFilesRef.current = next;
                        return next;
                    });
                    setSortingOrder(null);
                }
            } finally {
                pendingSlotsRef.current = Math.max(
                    0,
                    pendingSlotsRef.current - incomingFiles.length
                );
                if (!unmountedRef.current && pendingSlotsRef.current === 0)
                    setIsGeneratingPreviews(false);
            }
        },
        [maxFiles]
    );

    const onDrop = useCallback((acceptedFiles: File[]) => {
        if (isLoadingRef.current) {
            toast.error('Please wait for the conversion to finish before adding images.');
            return;
        }
        void addFiles(acceptedFiles);
    }, [addFiles]);

    // One toast per error kind instead of one per file.
    const onDropRejected = useCallback(
        (fileRejections: FileRejection[]) => {
            if (isLoadingRef.current)
                return;

            const namesByCode = new Map<string, string[]>();
            fileRejections.forEach(({ file, errors }) => {
                const code = errors[0]?.code ?? 'unknown';
                namesByCode.set(code, [...(namesByCode.get(code) ?? []), file.name]);
            });

            namesByCode.forEach((names, code) => {
                const list = summarizeNames(names);
                if (code === 'file-too-large')
                    toast.error(`${list}: too large. Maximum size is ${maxFileSizeMB}MB per image.`);
                else if (code === 'file-invalid-type')
                    toast.error(`${list}: not a supported image (${ACCEPTED_IMAGE_FORMATS_LABEL}).`);
                else
                    toast.error(`${list}: could not be added.`);
            });
        },
        [maxFileSizeMB]
    );

    // Kept enabled while busy (drops are ignored in onDrop): a disabled dropzone lets the
    // browser open a dropped file in the tab, which would discard the whole queue.
    const dropzone = useDropzone({
        onDrop,
        accept: ACCEPTED_IMAGE_TYPES,
        multiple: true,
        maxSize: maxFileSizeMB * 1024 * 1024,
        onDropRejected,
        noClick: true,
        noKeyboard: true,
    });

    const handleRotate = useCallback((id: string) => {
        setImageFiles((prev) =>
            prev.map((file) =>
                file.id === id
                    ? { ...file, rotation: (file.rotation + 90) % 360 }
                    : file
            )
        );
    }, []);

    const handleRemoveFile = useCallback((id: string) => {
        setImageFiles((prev) => {
            const target = prev.find((file) => file.id === id);
            revokeBlobUrl(target?.previewImageUrl);
            const next = prev.filter((file) => file.id !== id);
            imageFilesRef.current = next;
            return next;
        });
        setSortingOrder(null);
    }, []);

    const handleClearFiles = useCallback(() => {
        imageFilesRef.current.forEach((file) => {
            revokeBlobUrl(file.previewImageUrl);
        });
        imageFilesRef.current = [];
        pendingSlotsRef.current = 0;
        setImageFiles([]);
        setSortingOrder(null);
    }, []);

    const handleSortByName = useCallback(() => {
        const nextOrder = !sortingOrderRef.current;
        sortingOrderRef.current = nextOrder;
        setSortingOrder(nextOrder);
        setImageFiles((prev) =>
            [...prev].sort((a, b) =>
                nextOrder
                    ? compareFileNames(a.name, b.name)
                    : compareFileNames(b.name, a.name)
            )
        );
    }, []);

    return {
        imageFiles,
        setImageFiles,
        isLoading,
        setIsLoading,
        isGeneratingPreviews,
        sortingOrder,

        sensors,
        handleDragEnd,
        dropzone,

        handleRotate,
        handleRemoveFile,
        handleClearFiles,
        addFiles,
        handleSortByName,

        fileLimits: { maxFiles, maxFileSizeMB },
    };
}
