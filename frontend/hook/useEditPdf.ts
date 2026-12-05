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
import type { FileMeta } from '@/hook/fileMeta';
import { createBlobUrlFromBytes } from '@/lib/blobUrls';
import { cloneOverlays } from '@/lib/editOverlayUtils';
import { isProtectedPdfError, protectedPdfMessage } from '@/lib/pdfEncryption';
import { prepareEditImage } from '@/lib/editImage';
import {
    canRedo,
    canUndo,
    createUndoStack,
    pushUndo,
    redoOnce,
    undoOnce,
    type UndoStack,
} from '@/lib/editUndo';
import { summarizeToolResult } from '@/lib/toolSummary';
import { uuid } from '@/lib/utils';
import { flattenEditedPdf } from '@/service/pdfEditService';
import { PdfPageRenderer } from '@/service/pdfPageRenderService';
import { isAbortError } from '@/service/processing';
import type {
    EditImageBytes,
    EditTool,
    OverlayObject,
    PageLayout,
} from '@/types/editOverlay';
import { EDIT_PAGE_MEMORY_WARNING } from '@/types/editOverlay';
import type { ToolSummary } from '@/types/toolResult';

interface UseEditPdfOptions {
    pdfFile: FileMeta | null;
    setIsLoading: Dispatch<SetStateAction<boolean>>;
    onInvalidDocument?: () => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;

export function useEditPdf({ pdfFile, setIsLoading, onInvalidDocument }: UseEditPdfOptions) {
    const { result, setResult, clearResult } = useManagedToolResult();
    const rendererRef = useRef<PdfPageRenderer | null>(null);
    const sourceBytesRef = useRef<Uint8Array | null>(null);
    const overlaysRef = useRef<OverlayObject[]>([]);
    const warnedPageCountRef = useRef(false);
    const abortControllerRef = useRef<AbortController | null>(null);
    const fileIdRef = useRef<string | null>(null);
    const imageUrlsRef = useRef<Record<string, string>>({});
    const thumbnailInFlightRef = useRef(new Set<number>());
    const thumbnailsRef = useRef<Record<number, string>>({});

    const [pageLayouts, setPageLayouts] = useState<PageLayout[]>([]);
    const [overlays, setOverlaysState] = useState<OverlayObject[]>([]);
    const [images, setImages] = useState<Record<string, EditImageBytes>>({});
    const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
    const [thumbnails, setThumbnails] = useState<Record<number, string>>({});
    const [undoStack, setUndoStack] = useState<UndoStack<OverlayObject[]>>(createUndoStack());
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [editingTextId, setEditingTextId] = useState<string | null>(null);
    const [tool, setTool] = useState<EditTool>('select');
    const [zoom, setZoomState] = useState(1);
    const [currentPageIndex, setCurrentPageIndex] = useState(0);
    const [isDocumentReady, setIsDocumentReady] = useState(false);
    const [isLoadingDocument, setIsLoadingDocument] = useState(false);
    const [progressPercent, setProgressPercent] = useState(0);
    const [progressLabel, setProgressLabel] = useState('Idle');

    // Resolve against the ref synchronously so overlaysRef is always the latest value, even
    // before React renders (a lazily-run updater left it stale between setState and render).
    const setOverlays = useCallback((next: OverlayObject[] | ((prev: OverlayObject[]) => OverlayObject[])) => {
        const resolved = typeof next === 'function' ? next(overlaysRef.current) : next;
        overlaysRef.current = resolved;
        setOverlaysState(resolved);
    }, []);

    const resetEditor = useCallback(() => {
        rendererRef.current?.destroy();
        rendererRef.current = null;
        sourceBytesRef.current = null;
        overlaysRef.current = [];
        Object.values(imageUrls).forEach((url) => URL.revokeObjectURL(url));
        setPageLayouts([]);
        setOverlaysState([]);
        setImages({});
        setImageUrls({});
        setThumbnails({});
        setUndoStack(createUndoStack());
        setSelectedId(null);
        setEditingTextId(null);
        setTool('select');
        setZoomState(1);
        setCurrentPageIndex(0);
        setIsDocumentReady(false);
        setProgressPercent(0);
        setProgressLabel('Idle');
        clearResult();
        warnedPageCountRef.current = false;
    }, [clearResult, imageUrls]);

    // A flattened PDF no longer matches once overlays change (edit, undo, redo).
    useEffect(() => {
        clearResult();
    }, [clearResult, overlays]);

    useEffect(() => {
        imageUrlsRef.current = imageUrls;
    }, [imageUrls]);

    useEffect(() => {
        thumbnailsRef.current = thumbnails;
    }, [thumbnails]);

    useEffect(() => {
        const fileId = pdfFile?.id ?? null;
        if (fileId === fileIdRef.current)
            return;

        fileIdRef.current = fileId;
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setIsLoading(false);
        rendererRef.current?.destroy();
        rendererRef.current = null;
        sourceBytesRef.current = null;
        overlaysRef.current = [];
        setOverlaysState([]);
        setUndoStack(createUndoStack());
        setSelectedId(null);
        setEditingTextId(null);
        setTool('select');
        setZoomState(1);
        setCurrentPageIndex(0);
        setThumbnails({});
        setImages({});
        setImageUrls((prev) => {
            Object.values(prev).forEach((url) => URL.revokeObjectURL(url));
            return {};
        });
        setIsDocumentReady(false);
        clearResult();

        if (!pdfFile) {
            setPageLayouts([]);
            setIsLoadingDocument(false);
            return;
        }

        let cancelled = false;
        const renderer = new PdfPageRenderer();
        rendererRef.current = renderer;
        setIsLoadingDocument(true);

        (async () => {
            try {
                const bytes = new Uint8Array(await pdfFile.file.arrayBuffer());
                if (cancelled)
                    return;
                sourceBytesRef.current = bytes;
                const layouts = await renderer.load(bytes);
                if (cancelled)
                    return;
                setPageLayouts(layouts);
                setIsDocumentReady(true);
                if (!warnedPageCountRef.current && layouts.length >= EDIT_PAGE_MEMORY_WARNING) {
                    warnedPageCountRef.current = true;
                    toast('Large PDF loaded. Only nearby pages are rendered to save memory.');
                }
            } catch (error) {
                if (cancelled)
                    return;
                console.error('Failed to open PDF for editing:', error);
                toast.error(isProtectedPdfError(error)
                    ? protectedPdfMessage(pdfFile.name)
                    : "Couldn't open this PDF for editing. It may be damaged.");
                onInvalidDocument?.();
            } finally {
                if (!cancelled)
                    setIsLoadingDocument(false);
            }
        })();

        return () => {
            cancelled = true;
            renderer.destroy();
            if (rendererRef.current === renderer)
                rendererRef.current = null;
        };
    }, [clearResult, onInvalidDocument, pdfFile, setIsLoading]);

    useEffect(() => {
        return () => {
            Object.values(imageUrlsRef.current).forEach((url) => URL.revokeObjectURL(url));
            rendererRef.current?.destroy();
            abortControllerRef.current?.abort();
        };
    }, []);

    // Snapshot now: inside a lazily-run updater overlaysRef would already hold the post-change list.
    const captureHistory = useCallback(() => {
        const snapshot = cloneOverlays(overlaysRef.current);
        setUndoStack((stack) => pushUndo(stack, snapshot));
    }, []);

    const commitOverlays = useCallback((next: OverlayObject[]) => {
        captureHistory();
        setOverlays(next);
    }, [captureHistory, setOverlays]);

    const updateOverlay = useCallback((id: string, patch: Partial<OverlayObject>) => {
        commitOverlays(overlaysRef.current.map((overlay) => (
            overlay.id === id ? { ...overlay, ...patch } as OverlayObject : overlay
        )));
    }, [commitOverlays]);

    const liveUpdateOverlay = useCallback((id: string, next: OverlayObject) => {
        setOverlays(overlaysRef.current.map((overlay) => (overlay.id === id ? next : overlay)));
    }, [setOverlays]);

    const addOverlay = useCallback((overlay: OverlayObject) => {
        commitOverlays([...overlaysRef.current, overlay]);
        setSelectedId(overlay.id);
    }, [commitOverlays]);

    const removeSelected = useCallback(() => {
        if (!selectedId)
            return;
        const next = overlaysRef.current.filter((overlay) => overlay.id !== selectedId);
        commitOverlays(next);
        setSelectedId(null);
        setEditingTextId(null);
    }, [commitOverlays, selectedId]);

    const undo = useCallback(() => {
        const resultUndo = undoOnce(undoStack, cloneOverlays(overlaysRef.current));
        if (!resultUndo)
            return;
        setUndoStack(resultUndo.stack);
        setOverlays(resultUndo.current);
        setSelectedId(null);
        setEditingTextId(null);
    }, [setOverlays, undoStack]);

    const redo = useCallback(() => {
        const resultRedo = redoOnce(undoStack, cloneOverlays(overlaysRef.current));
        if (!resultRedo)
            return;
        setUndoStack(resultRedo.stack);
        setOverlays(resultRedo.current);
        setSelectedId(null);
        setEditingTextId(null);
    }, [setOverlays, undoStack]);

    const setZoom = useCallback((value: number | ((prev: number) => number)) => {
        setZoomState((prev) => {
            const next = typeof value === 'function' ? value(prev) : value;
            return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100));
        });
    }, []);

    const fitWidth = useCallback((containerWidth: number) => {
        const layout = pageLayouts[currentPageIndex];
        if (!layout)
            return;
        setZoom(containerWidth / Math.max(1, layout.width));
    }, [currentPageIndex, pageLayouts, setZoom]);

    const addImageOverlay = useCallback(async (file: File, pageIndex: number) => {
        try {
            const prepared = await prepareEditImage(file);
            const imageId = uuid();
            const layout = pageLayouts[pageIndex];
            const maxW = layout ? Math.min(layout.width * 0.5, prepared.width) : prepared.width;
            const scale = maxW / Math.max(1, prepared.width);
            const width = prepared.width * scale;
            const height = prepared.height * scale;
            const blob = new Blob([prepared.bytes], { type: prepared.mime });
            const url = URL.createObjectURL(blob);

            setImages((prev) => ({ ...prev, [imageId]: { mime: prepared.mime, bytes: prepared.bytes } }));
            setImageUrls((prev) => ({ ...prev, [imageId]: url }));
            addOverlay({
                id: uuid(),
                kind: 'image',
                pageIndex,
                x: layout ? (layout.width - width) / 2 : 40,
                y: layout ? (layout.height - height) / 2 : 40,
                width,
                height,
                rotation: 0,
                opacity: 1,
                imageId,
            });
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Unable to add that image.');
        }
    }, [addOverlay, pageLayouts]);

    const renderPage = useCallback(async (
        pageIndex: number,
        canvas: HTMLCanvasElement,
        scale: number,
        signal?: AbortSignal
    ) => {
        await rendererRef.current?.renderPage(pageIndex, canvas, scale, signal);
    }, []);

    const requestThumbnail = useCallback(async (pageIndex: number) => {
        if (thumbnailsRef.current[pageIndex] || thumbnailInFlightRef.current.has(pageIndex))
            return;
        thumbnailInFlightRef.current.add(pageIndex);
        try {
            const url = await rendererRef.current?.renderThumbnail(pageIndex);
            if (!url)
                return;
            setThumbnails((prev) => (prev[pageIndex] ? prev : { ...prev, [pageIndex]: url }));
        } catch {
            // thumbnails are best-effort
        } finally {
            thumbnailInFlightRef.current.delete(pageIndex);
        }
    }, []);

    const cancelProcessing = useCallback(() => {
        abortControllerRef.current?.abort();
    }, []);

    const handleDownload = useCallback(async () => {
        const sourceBytes = sourceBytesRef.current;
        if (!sourceBytes || !pdfFile) {
            toast.error('Open a PDF before downloading.');
            return;
        }

        const startedForId = pdfFile.id;
        const startedOverlays = overlaysRef.current;
        abortControllerRef.current?.abort();
        const controller = new AbortController();
        abortControllerRef.current = controller;
        setIsLoading(true);
        setProgressPercent(0);
        setProgressLabel('Flattening edits...');

        try {
            const flattened = await flattenEditedPdf({
                sourceBytes,
                overlays: overlaysRef.current,
                images,
                pageLayouts,
                originalFilename: pdfFile.name,
                signal: controller.signal,
                onProgress: ({ completed, total }) => {
                    if (abortControllerRef.current !== controller)
                        return;
                    const next = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
                    setProgressPercent(next);
                    setProgressLabel(`Flattening page ${completed}/${total}`);
                },
            });

            if (abortControllerRef.current !== controller || fileIdRef.current !== startedForId)
                return;
            if (overlaysRef.current !== startedOverlays) {
                toast('Edits changed while preparing the download. Click Download again.');
                return;
            }

            const blobInfo = createBlobUrlFromBytes(flattened.bytes, 'application/pdf');
            setResult({
                kind: 'single',
                modeLabel: 'Edit PDF',
                file: {
                    url: blobInfo.url,
                    filename: flattened.filename,
                    mimeType: 'application/pdf',
                    sizeBytes: blobInfo.sizeBytes,
                },
            });
            setProgressPercent(100);
            setProgressLabel('Download ready');
            toast.success('Edited PDF ready to download.');
        } catch (error) {
            if (isAbortError(error) || controller.signal.aborted) {
                if (abortControllerRef.current === controller)
                    toast('Download cancelled.');
                return;
            }
            console.error('Failed to flatten edited PDF:', error);
            toast.error(error instanceof Error ? error.message : 'Failed to flatten PDF.');
        } finally {
            if (abortControllerRef.current === controller) {
                abortControllerRef.current = null;
                setIsLoading(false);
            }
        }
    }, [images, pageLayouts, pdfFile, setIsLoading, setResult]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target;
            const typing = target instanceof HTMLElement
                && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable);

            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
                if (typing)
                    return;
                event.preventDefault();
                if (event.shiftKey)
                    redo();
                else
                    undo();
                return;
            }

            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
                if (typing)
                    return;
                event.preventDefault();
                redo();
                return;
            }

            if (event.key === 'Escape') {
                setTool('select');
                setSelectedId(null);
                setEditingTextId(null);
                return;
            }

            if ((event.key === 'Delete' || event.key === 'Backspace') && !typing) {
                event.preventDefault();
                removeSelected();
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [redo, removeSelected, undo]);

    const selected = overlays.find((overlay) => overlay.id === selectedId) ?? null;
    const currentLayout = pageLayouts[currentPageIndex] ?? null;
    const pageOverlays = useMemo(
        () => overlays.filter((overlay) => overlay.pageIndex === currentPageIndex),
        [currentPageIndex, overlays]
    );

    const summary = useMemo<ToolSummary | null>(() => {
        if (result)
            return summarizeToolResult(result);
        if (!pdfFile)
            return null;
        return {
            phase: 'planned',
            modeLabel: 'Edit PDF',
            outputCount: 1,
            outputNames: [pdfFile.name.replace(/\.pdf$/i, '') + '_edited.pdf'],
            totalSizeBytes: pdfFile.size,
            isEstimatedSize: true,
            zipAvailable: false,
            note: 'Overlays flatten into a new PDF. Original file is not changed.',
        };
    }, [pdfFile, result]);

    const hasUnsavedOverlays = overlays.length > 0;

    return {
        result,
        summary,
        pageLayouts,
        currentLayout,
        overlays,
        pageOverlays,
        images,
        imageUrls,
        thumbnails,
        selected,
        selectedId,
        setSelectedId,
        editingTextId,
        setEditingTextId,
        tool,
        setTool,
        zoom,
        setZoom,
        fitWidth,
        currentPageIndex,
        setCurrentPageIndex,
        isDocumentReady,
        isLoadingDocument,
        progressPercent,
        progressLabel,
        canUndo: canUndo(undoStack),
        canRedo: canRedo(undoStack),
        undo,
        redo,
        addOverlay,
        updateOverlay,
        liveUpdateOverlay,
        captureHistory,
        commitOverlays,
        setOverlays,
        removeSelected,
        addImageOverlay,
        renderPage,
        requestThumbnail,
        handleDownload,
        cancelProcessing,
        resetEditor,
        hasUnsavedOverlays,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
    };
}
