'use client';

import React, { useEffect, useRef } from 'react';

import OverlayShape from '@/components/edit/OverlayShape';
import type { Point } from '@/lib/editCoords';
import {
    getOverlayBounds,
    hitTestOverlay,
    moveOverlay,
    resizeOverlay,
    type ResizeHandle,
} from '@/lib/editOverlayUtils';
import { cn, uuid } from '@/lib/utils';
import type {
    EditTool,
    OverlayObject,
    PageLayout,
} from '@/types/editOverlay';
import {
    HIGHLIGHT_DEFAULT_COLOR,
    HIGHLIGHT_DEFAULT_OPACITY,
    WHITEOUT_DEFAULT_COLOR,
} from '@/types/editOverlay';

interface EditCanvasProps {
    layout: PageLayout | null;
    overlays: OverlayObject[];
    imageUrls: Record<string, string>;
    tool: EditTool;
    zoom: number;
    selectedId: string | null;
    editingTextId: string | null;
    disabled?: boolean;
    onSelect: (id: string | null) => void;
    onEditingText: (id: string | null) => void;
    onAddOverlay: (overlay: OverlayObject) => void;
    onLiveUpdate: (id: string, overlay: OverlayObject) => void;
    onCaptureHistory: () => void;
    setOverlays: (overlays: OverlayObject[]) => void;
    onUpdateOverlay: (id: string, patch: Partial<OverlayObject>) => void;
    renderPage: (pageIndex: number, canvas: HTMLCanvasElement, scale: number, signal?: AbortSignal) => Promise<void>;
    /** Something new was drawn completely. */
    onFinish?: () => void;
    /** Lies between the page and what was drawn on it. */
    under?: React.ReactNode;
    /** Lies over everything. */
    children?: React.ReactNode;
}

type DragMode = 'move' | 'resize' | 'draw' | 'ink' | null;

interface DragState {
    mode: DragMode;
    overlayId?: string;
    handle?: ResizeHandle;
    start: Point;
    last: Point;
    snapshot: OverlayObject[];
    historyCaptured?: boolean;
}

const MOVE_HISTORY_THRESHOLD = 3;

const toViewportPoint = (event: React.PointerEvent, svg: SVGSVGElement, layout: PageLayout): Point => {
    const rect = svg.getBoundingClientRect();
    return {
        x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * layout.width,
        y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * layout.height,
    };
};

const findTopHit = (overlays: OverlayObject[], point: Point): OverlayObject | null => {
    for (let i = overlays.length - 1; i >= 0; i--) {
        if (hitTestOverlay(overlays[i], point))
            return overlays[i];
    }
    return null;
};

const createDrawOverlay = (
    tool: EditTool,
    pageIndex: number,
    start: Point,
    end: Point
): OverlayObject | null => {
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const width = Math.abs(end.x - start.x);
    const height = Math.abs(end.y - start.y);

    if (tool === 'line' || tool === 'arrow') {
        return {
            id: uuid(),
            kind: tool,
            pageIndex,
            x1: start.x,
            y1: start.y,
            x2: end.x,
            y2: end.y,
            rotation: 0,
            opacity: 1,
            stroke: '#000000',
            strokeWidth: 2,
        };
    }

    if (tool === 'text') {
        return {
            id: uuid(),
            kind: 'text',
            pageIndex,
            x: start.x,
            y: start.y,
            width: Math.max(160, width),
            height: Math.max(36, height),
            rotation: 0,
            opacity: 1,
            content: 'Text',
            fontSize: 16,
            color: '#000000',
            align: 'left',
            bold: false,
        };
    }

    if (width < 4 && height < 4)
        return null;

    if (tool === 'rect' || tool === 'ellipse') {
        return {
            id: uuid(),
            kind: tool,
            pageIndex,
            x,
            y,
            width: Math.max(8, width),
            height: Math.max(8, height),
            rotation: 0,
            opacity: 1,
            stroke: '#000000',
            fill: null,
            strokeWidth: 2,
        };
    }

    if (tool === 'highlight') {
        return {
            id: uuid(),
            kind: 'highlight',
            pageIndex,
            x,
            y,
            width: Math.max(8, width),
            height: Math.max(8, height),
            rotation: 0,
            opacity: HIGHLIGHT_DEFAULT_OPACITY,
            color: HIGHLIGHT_DEFAULT_COLOR,
        };
    }

    if (tool === 'whiteout') {
        return {
            id: uuid(),
            kind: 'whiteout',
            pageIndex,
            x,
            y,
            width: Math.max(8, width),
            height: Math.max(8, height),
            rotation: 0,
            opacity: 1,
            color: WHITEOUT_DEFAULT_COLOR,
        };
    }

    return null;
};

const EditCanvas: React.FC<EditCanvasProps> = ({
    layout,
    overlays,
    imageUrls,
    tool,
    zoom,
    selectedId,
    editingTextId,
    disabled,
    onSelect,
    onEditingText,
    onAddOverlay,
    onLiveUpdate,
    onCaptureHistory,
    setOverlays,
    onUpdateOverlay,
    renderPage,
    onFinish,
    under,
    children,
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const dragRef = useRef<DragState | null>(null);
    const drawnRef = useRef<PageLayout | null>(null);
    const overlaysRef = useRef(overlays);

    useEffect(() => {
        overlaysRef.current = overlays;
    }, [overlays]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !layout)
            return;
        const controller = new AbortController();
        // Zooming and resizing go through many sizes; a page that is already there waits until they rest.
        const timer = setTimeout(async () => {
            try {
                await renderPage(layout.pageIndex, canvas, zoom, controller.signal);
                if (!controller.signal.aborted) drawnRef.current = layout;
            } catch (error) {
                if (!controller.signal.aborted)
                    console.error('Failed to render PDF page:', error);
            }
        }, drawnRef.current === layout ? 150 : 0);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [layout, renderPage, zoom]);

    if (!layout) {
        return (
            <div className="flex flex-1 items-center justify-center text-sm text-on-band">
                Loading page...
            </div>
        );
    }

    const selected = overlays.find((overlay) => overlay.id === selectedId) ?? null;
    const selectedBounds = selected ? getOverlayBounds(selected) : null;

    const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
        if (disabled || !svgRef.current)
            return;
        const point = toViewportPoint(event, svgRef.current, layout);
        const handle = (event.target as HTMLElement).dataset.handle as ResizeHandle | undefined;

        if (tool === 'select') {
            if (handle && selected) {
                dragRef.current = {
                    mode: 'resize',
                    overlayId: selected.id,
                    handle,
                    start: point,
                    last: point,
                    snapshot: overlays.map((overlay) => overlay),
                    historyCaptured: false,
                };
                event.currentTarget.setPointerCapture(event.pointerId);
                return;
            }

            const hit = findTopHit(overlays, point);
            onSelect(hit?.id ?? null);
            onEditingText(null);
            if (!hit)
                return;

            dragRef.current = {
                mode: 'move',
                overlayId: hit.id,
                start: point,
                last: point,
                snapshot: overlays.map((overlay) => overlay),
                historyCaptured: false,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
        }

        if (tool === 'ink') {
            const ink: OverlayObject = {
                id: uuid(),
                kind: 'ink',
                pageIndex: layout.pageIndex,
                points: [point],
                rotation: 0,
                opacity: 1,
                stroke: '#000000',
                strokeWidth: 2,
            };
            onCaptureHistory();
            setOverlays([...overlays, ink]);
            onSelect(ink.id);
            dragRef.current = {
                mode: 'ink',
                overlayId: ink.id,
                start: point,
                last: point,
                snapshot: overlays,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
        }

        dragRef.current = {
            mode: 'draw',
            start: point,
            last: point,
            snapshot: overlays,
            historyCaptured: false,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
        const drag = dragRef.current;
        if (!drag || !svgRef.current)
            return;
        const point = toViewportPoint(event, svgRef.current, layout);
        const dx = point.x - drag.last.x;
        const dy = point.y - drag.last.y;

        if ((drag.mode === 'move' || drag.mode === 'resize') && !drag.historyCaptured) {
            if (Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < MOVE_HISTORY_THRESHOLD)
                return;
            onCaptureHistory();
            drag.historyCaptured = true;
        }

        drag.last = point;

        if (drag.mode === 'move' && drag.overlayId) {
            const current = overlaysRef.current.find((overlay) => overlay.id === drag.overlayId);
            if (current)
                onLiveUpdate(drag.overlayId, moveOverlay(current, dx, dy));
            return;
        }

        if (drag.mode === 'resize' && drag.overlayId && drag.handle) {
            const current = overlaysRef.current.find((overlay) => overlay.id === drag.overlayId);
            if (current)
                onLiveUpdate(drag.overlayId, resizeOverlay(current, drag.handle, dx, dy));
            return;
        }

        if (drag.mode === 'ink' && drag.overlayId) {
            const current = overlaysRef.current.find((overlay) => overlay.id === drag.overlayId);
            if (current && current.kind === 'ink') {
                onLiveUpdate(drag.overlayId, {
                    ...current,
                    points: [...current.points, point],
                });
            }
            return;
        }

        if (drag.mode === 'draw') {
            const draft = createDrawOverlay(tool, layout.pageIndex, drag.start, point);
            if (!draft)
                return;
            const withoutDraft = overlaysRef.current.filter((overlay) => overlay.id !== drag.overlayId);
            if (!drag.overlayId) {
                if (!drag.historyCaptured) {
                    onCaptureHistory();
                    drag.historyCaptured = true;
                }
                drag.overlayId = draft.id;
                setOverlays([...withoutDraft, draft]);
                onSelect(draft.id);
            } else {
                onLiveUpdate(drag.overlayId, { ...draft, id: drag.overlayId });
            }
        }
    };

    const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (!drag)
            return;

        if (drag.mode === 'draw' && !drag.overlayId && tool === 'text') {
            const created = createDrawOverlay(tool, layout.pageIndex, drag.start, drag.start);
            if (created) {
                onCaptureHistory();
                drag.overlayId = created.id;
                setOverlays([...overlaysRef.current, created]);
                onSelect(created.id);
                onEditingText(created.id);
            }
        } else if (drag.mode === 'draw' && drag.overlayId && tool === 'text') {
            onEditingText(drag.overlayId);
        }

        if (tool !== 'select' && tool !== 'image' && drag.overlayId) {
            onSelect(drag.overlayId);
            onFinish?.();
        }

        try {
            event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
            // ignore
        }
    };

    const handleDoubleClick = (event: React.PointerEvent<SVGSVGElement>) => {
        if (!svgRef.current)
            return;
        const point = toViewportPoint(event, svgRef.current, layout);
        const hit = findTopHit(overlays, point);
        if (hit?.kind === 'text') {
            onSelect(hit.id);
            onCaptureHistory();
            onEditingText(hit.id);
        }
    };

    const handles: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    const handleSize = 12 / zoom;
    const cursor = tool === 'select' ? 'default' : 'crosshair';

    return (
        <div tabIndex={0} role="region" aria-label="Page being edited" className="relative max-h-[calc(100dvh-13rem)] min-h-80 flex-1 overflow-auto">
            <div
                className="relative mx-auto"
                style={{ width: layout.width * zoom, height: layout.height * zoom }}
            >
                <canvas ref={canvasRef} className="absolute inset-0 h-full w-full bg-white" />
                {under}
                <svg
                    ref={svgRef}
                    className={cn('absolute inset-0 h-full w-full', tool === 'select' && !selected ? 'touch-pan-x touch-pan-y' : 'touch-none')}
                    viewBox={`0 0 ${layout.width} ${layout.height}`}
                    style={{ cursor }}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onDoubleClick={handleDoubleClick}
                >
                    {overlays.map((overlay) => (
                        <OverlayShape
                            key={overlay.id}
                            overlay={overlay}
                            imageUrls={imageUrls}
                            selected={overlay.id === selectedId}
                        />
                    ))}

                    {selected && selectedBounds && selected.kind !== 'ink' && (
                        <g>
                            <rect
                                x={selectedBounds.x}
                                y={selectedBounds.y}
                                width={selectedBounds.width}
                                height={selectedBounds.height}
                                fill="none"
                                stroke="#1f49ff"
                                strokeWidth={1.5 / zoom}
                                strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                                pointerEvents="none"
                            />
                            {handles.map((handle) => {
                                const x = handle.includes('w')
                                    ? selectedBounds.x
                                    : handle.includes('e')
                                        ? selectedBounds.x + selectedBounds.width
                                        : selectedBounds.x + selectedBounds.width / 2;
                                const y = handle.includes('n')
                                    ? selectedBounds.y
                                    : handle.includes('s')
                                        ? selectedBounds.y + selectedBounds.height
                                        : selectedBounds.y + selectedBounds.height / 2;
                                return (
                                    <rect
                                        key={handle}
                                        data-handle={handle}
                                        x={x - handleSize / 2}
                                        y={y - handleSize / 2}
                                        width={handleSize}
                                        height={handleSize}
                                        fill="#fff"
                                        stroke="#1f49ff"
                                        style={{ cursor: `${handle}-resize` }}
                                    />
                                );
                            })}
                        </g>
                    )}
                </svg>

                {editingTextId && selected?.kind === 'text' && selected.id === editingTextId && (
                    <textarea
                        aria-label="Text" className="absolute resize-none border-2 border-[#1f49ff] bg-white/90 p-1 text-black outline-none"
                        style={{
                            left: selected.x * zoom,
                            top: selected.y * zoom,
                            width: selected.width * zoom,
                            height: selected.height * zoom,
                            fontSize: selected.fontSize * zoom,
                            color: selected.color,
                            fontFamily: 'PDFSuite Notes, sans-serif',
                            lineHeight: 1.25,
                            fontWeight: selected.bold ? 700 : 400,
                            textAlign: selected.align,
                        }}
                        value={selected.content}
                        autoFocus
                        onFocus={(event) => { if (selected.content === 'Text') event.target.select(); }}
                        onChange={(event) => onLiveUpdate(selected.id, { ...selected, content: event.target.value })}
                        onBlur={() => onEditingText(null)}
                    />
                )}
                {children}
            </div>
        </div>
    );
};

export default EditCanvas;
