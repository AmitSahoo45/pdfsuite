'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useDropzone, type FileRejection } from 'react-dropzone';
import {
    KeyboardSensor,
    PointerSensor,
    TouchSensor,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';

import { revokeBlobUrl } from '@/lib/blobUrls';
import { loadImagePreviewAndSize } from '@/lib/imagePrepare';
import { debounce, uuid } from '@/lib/utils';
import {
    ACCEPTED_IMAGE_TYPES,
    IMAGE_TO_PDF_MAX_FILES,
    IMAGE_TO_PDF_MAX_FILE_SIZE_MB,
    type ImageFileMeta,
} from '@/types/imageToPdf';

export interface UseImageFilesOptions {
    maxFiles?: number;
    maxFileSizeMB?: number;
}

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

    useEffect(() => {
        imageFilesRef.current = imageFiles;
    }, [imageFiles]);

    useEffect(() => {
        sortingOrderRef.current = sortingOrder;
    }, [sortingOrder]);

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
                    `You can only add ${maxFiles} images in total. Please remove some images first.`
                );
                incomingFiles = incomingFiles.slice(0, availableSlots);
            }

            if (incomingFiles.length === 0)
                return;

            pendingSlotsRef.current += incomingFiles.length;
            setIsGeneratingPreviews(true);

            try {
                const newMetas: ImageFileMeta[] = [];

                for (const file of incomingFiles) {
                    try {
                        const loaded = await loadImagePreviewAndSize(file);
                        if (unmountedRef.current) {
                            revokeBlobUrl(loaded.previewUrl);
                            continue;
                        }

                        newMetas.push({
                            id: uuid(),
                            file,
                            name: file.name,
                            size: file.size,
                            pages: 1,
                            rotation: 0,
                            previewImageUrl: loaded.previewUrl,
                            width: loaded.width,
                            height: loaded.height,
                            mimeType: file.type || 'image/*',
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

    const onDropRejected = useCallback(
        (fileRejections: FileRejection[]) => {
            fileRejections.forEach(({ file, errors }) => {
                errors.forEach(({ code, message }) => {
                    let userMessage = message;
                    if (code === 'file-too-large')
                        userMessage = `${file.name} is too large. Maximum size is ${maxFileSizeMB}MB.`;
                    else if (code === 'too-many-files')
                        userMessage = `Cannot add ${file.name}. Maximum number of images (${maxFiles}) reached.`;
                    else if (code === 'file-invalid-type')
                        userMessage = `${file.name} is not a supported image (JPG, PNG, WebP, GIF, BMP, AVIF).`;
                    toast.error(userMessage);
                });
            });
        },
        [maxFiles, maxFileSizeMB]
    );

    const dropzone = useDropzone({
        onDrop: addFiles,
        accept: ACCEPTED_IMAGE_TYPES,
        multiple: true,
        maxFiles,
        maxSize: maxFileSizeMB * 1024 * 1024,
        onDropRejected,
        noClick: true,
        noKeyboard: true,
        disabled: isLoading || isGeneratingPreviews,
    });

    const handleRotate = useMemo(
        () =>
            debounce((id: string) => {
                setImageFiles((prev) =>
                    prev.map((file) =>
                        file.id === id
                            ? { ...file, rotation: (file.rotation + 90) % 360 }
                            : file
                    )
                );
            }, 150),
        []
    );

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

    const handleSortByName = useMemo(
        () =>
            debounce(() => {
                const nextOrder = !sortingOrderRef.current;
                sortingOrderRef.current = nextOrder;
                setSortingOrder(nextOrder);
                setImageFiles((prev) =>
                    [...prev].sort((a, b) =>
                        nextOrder
                            ? a.name.localeCompare(b.name)
                            : b.name.localeCompare(a.name)
                    )
                );
            }, 200),
        []
    );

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
