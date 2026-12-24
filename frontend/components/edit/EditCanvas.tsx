'use client';

import React, { useEffect, useRef } from 'react';

import { createDrawOverlay } from '@/components/edit/drawOverlay';
import { focusItem, PAGE_AREA, showPanel } from '@/components/edit/focus';
import OverlayShape from '@/components/edit/OverlayShape';
import type { Point } from '@/lib/editCoords';
import {
    getOverlayBounds,
    handleArea,
    hitTestOverlay,
    moveOverlay,
    overlayLabel,
    resizeOverlay,
    type ResizeHandle,
} from '@/lib/editOverlayUtils';
import { cn, uuid } from '@/lib/utils';
import type {
    EditTool,
    OverlayObject,
    PageLayout,
} from '@/types/editOverlay';

interface EditCanvasProps {
    layout: PageLayout | null;
    overlays: OverlayObject[];
    imageUrls: Record<string, string>;
    tool: EditTool;
    zoom: number;
    selectedId: string | null;
    editingTextId: string | null;
    onSelect: (id: string | null) => void;
    onEditingText: (id: string | null) => void;
    onLiveUpdate: (id: string, overlay: OverlayObject) => void;
    /** Someone typed in the open box of a text. */
    onWrite: (id: string, content: string) => void;
    /** Comes before the first change of a drag. */
    onCaptureHistory: () => void;
    /** The browser broke the drag off, so nothing of it should stay. */
    onTakeBack: () => void;
    setOverlays: (overlays: OverlayObject[]) => void;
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
    /** Other fingers on the page do not take part. */
    pointerId: number;
    overlayId?: string;
    handle?: ResizeHandle;
    start: Point;
    /** As it was when the drag began, or the drawing so far. Several moves can come before the page is drawn again, so none counts on what shows. */
    item?: OverlayObject;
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

const EditCanvas: React.FC<EditCanvasProps> = ({
    layout,
    overlays,
    imageUrls,
    tool,
    zoom,
    selectedId,
    editingTextId,
    onSelect,
    onEditingText,
    onLiveUpdate,
    onWrite,
    onCaptureHistory,
    onTakeBack,
    setOverlays,
    renderPage,
    onFinish,
    under,
    children,
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const dragRef = useRef<DragState | null>(null);
    const drawnRef = useRef<PageLayout | null>(null);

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
        if (!svgRef.current || !event.isPrimary || event.button !== 0)
            return;
        const { pointerId } = event;
        const point = toViewportPoint(event, svgRef.current, layout);
        const handle = (event.target as HTMLElement).dataset.handle as ResizeHandle | undefined;

        if (tool === 'select') {
            if (handle && selected) {
                // The arrow keys go on from here. An open text box keeps the focus, or it would close.
                if (editingTextId !== selected.id) focusItem(selected.id);
                dragRef.current = {
                    mode: 'resize',
                    pointerId,
                    overlayId: selected.id,
                    handle,
                    start: point,
                    item: selected,
                    historyCaptured: false,
                };
                event.currentTarget.setPointerCapture(event.pointerId);
                return;
            }

            const hit = findTopHit(overlays, point);
            onSelect(hit?.id ?? null);
            onEditingText(null);
            focusItem(hit?.id ?? null);
            if (!hit)
                return;

            dragRef.current = {
                mode: 'move',
                pointerId,
                overlayId: hit.id,
                start: point,
                item: hit,
                historyCaptured: false,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
        }

        focusItem(null);
        if (tool === 'ink') {
            const ink: OverlayObject = {
                id: uuid(),
                kind: 'ink',
                pageIndex: layout.pageIndex,
                // Twice, so that a tap leaves a dot.
                points: [point, point],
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
                pointerId,
                overlayId: ink.id,
                start: point,
                item: ink,
                historyCaptured: true,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            return;
        }

        dragRef.current = {
            mode: 'draw',
            pointerId,
            start: point,
            historyCaptured: false,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
        const drag = dragRef.current;
        if (!drag || !svgRef.current || drag.pointerId !== event.pointerId)
            return;
        const point = toViewportPoint(event, svgRef.current, layout);
        const dx = point.x - drag.start.x;
        const dy = point.y - drag.start.y;

        if ((drag.mode === 'move' || drag.mode === 'resize') && !drag.historyCaptured) {
            if (Math.hypot(dx, dy) < MOVE_HISTORY_THRESHOLD)
                return;
            onCaptureHistory();
            drag.historyCaptured = true;
        }

        if (drag.mode === 'move' && drag.item) {
            onLiveUpdate(drag.item.id, moveOverlay(drag.item, dx, dy));
            return;
        }

        if (drag.mode === 'resize' && drag.item && drag.handle) {
            onLiveUpdate(drag.item.id, resizeOverlay(drag.item, drag.handle, dx, dy));
            return;
        }

        if (drag.mode === 'ink' && drag.item?.kind === 'ink') {
            drag.item = { ...drag.item, points: [...drag.item.points, point] };
            onLiveUpdate(drag.item.id, drag.item);
            return;
        }

        if (drag.mode === 'draw') {
            const draft = createDrawOverlay(tool, layout.pageIndex, drag.start, point);
            if (!draft)
                return;
            if (!drag.overlayId) {
                if (!drag.historyCaptured) {
                    onCaptureHistory();
                    drag.historyCaptured = true;
                }
                drag.overlayId = draft.id;
                setOverlays([...overlays, draft]);
                onSelect(draft.id);
            } else {
                onLiveUpdate(drag.overlayId, { ...draft, id: drag.overlayId });
            }
        }
    };

    const handlePointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId)
            return;
        dragRef.current = null;

        if (drag.mode === 'draw' && !drag.overlayId && tool === 'text') {
            const created = createDrawOverlay(tool, layout.pageIndex, drag.start, drag.start);
            if (created) {
                onCaptureHistory();
                drag.overlayId = created.id;
                setOverlays([...overlays, created]);
                onSelect(created.id);
                onEditingText(created.id);
            }
        } else if (drag.mode === 'draw' && drag.overlayId && tool === 'text') {
            onEditingText(drag.overlayId);
        }

        if (tool !== 'select' && tool !== 'image' && drag.overlayId) {
            onSelect(drag.overlayId);
            onFinish?.();
            // Text has its box open, and that takes the focus.
            if (tool !== 'text') focusItem(drag.overlayId);
        }

        try {
            event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {
            // ignore
        }
    };

    /** The browser scrolls the page instead, or something came in between. */
    const handlePointerCancel = (event: React.PointerEvent<SVGSVGElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId)
            return;
        dragRef.current = null;
        if (drag.historyCaptured)
            onTakeBack();
    };

    const handleDoubleClick = (event: React.PointerEvent<SVGSVGElement>) => {
        if (!svgRef.current)
            return;
        const point = toViewportPoint(event, svgRef.current, layout);
        const hit = findTopHit(overlays, point);
        if (hit?.kind === 'text') {
            onSelect(hit.id);
            onEditingText(hit.id);
        }
    };

    const handleKeyDown = (event: React.KeyboardEvent, overlay: OverlayObject) => {
        if (event.key !== 'Enter')
            return;
        // Otherwise the key would also press or write in what gets the focus.
        event.preventDefault();
        if (event.repeat)
            return;
        if (overlay.kind === 'text') {
            onSelect(overlay.id);
            onEditingText(overlay.id);
        } else {
            showPanel();
        }
    };

    // Eight areas for a finger would cover a signature, so there only the corners have one.
    const coarse = selected !== null && window.matchMedia('(pointer: coarse)').matches;
    const line = selected?.kind === 'line' || selected?.kind === 'arrow' ? selected : null;
    const handles: ResizeHandle[] = line ? ['nw', 'se'] : coarse ? ['nw', 'ne', 'se', 'sw'] : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    const handleReach = (coarse ? 20 : 14) / zoom;
    const handleSize = 12 / zoom;
    // On the corners of a short line of text they would hide its first letters.
    const handleGap = selectedBounds && !line && Math.min(selectedBounds.width, selectedBounds.height) * zoom < 36 ? handleSize / 2 : 0;
    const cursor = tool === 'select' ? 'default' : 'crosshair';

    return (
        <div id={PAGE_AREA} tabIndex={0} role="region" aria-label="Page being edited" className="relative max-h-[calc(100dvh-13rem)] min-h-80 flex-1 overflow-auto">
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
                    // The handler below gives the focus to the item that it picks, which is not always the one under the pointer.
                    onMouseDown={(event) => event.preventDefault()}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerCancel}
                    onDoubleClick={handleDoubleClick}
                >
                    {overlays.map((overlay) => {
                        const bounds = getOverlayBounds(overlay);
                        const gap = 5 / zoom;
                        return (
                            <g
                                key={overlay.id}
                                data-overlay={overlay.id}
                                role="group"
                                tabIndex={tool === 'select' ? 0 : -1}
                                aria-label={overlayLabel(overlay)}
                                className="group/item outline-none"
                                onFocus={() => { if (overlay.id !== selectedId) onSelect(overlay.id); }}
                                onKeyDown={(event) => handleKeyDown(event, overlay)}
                            >
                                <OverlayShape
                                    overlay={overlay}
                                    imageUrls={imageUrls}
                                    selected={overlay.id === selectedId}
                                />
                                {/* Not every browser draws an outline inside a drawing, and in the dark theme it would be pale on white paper. */}
                                <rect
                                    className="hidden group-focus-visible/item:block"
                                    x={bounds.x - gap}
                                    y={bounds.y - gap}
                                    width={bounds.width + (gap * 2)}
                                    height={bounds.height + (gap * 2)}
                                    fill="none"
                                    stroke="#1f49ff"
                                    strokeWidth={3 / zoom}
                                    pointerEvents="none"
                                />
                            </g>
                        );
                    })}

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
                            {/* The other tools draw where a handle would be. */}
                            {tool === 'select' && handles.map((handle) => {
                                const x = line
                                    ? (handle === 'nw' ? line.x1 : line.x2)
                                    : handle.includes('w')
                                        ? selectedBounds.x - handleGap
                                        : handle.includes('e')
                                            ? selectedBounds.x + selectedBounds.width + handleGap
                                            : selectedBounds.x + selectedBounds.width / 2;
                                const y = line
                                    ? (handle === 'nw' ? line.y1 : line.y2)
                                    : handle.includes('n')
                                        ? selectedBounds.y - handleGap
                                        : handle.includes('s')
                                            ? selectedBounds.y + selectedBounds.height + handleGap
                                            : selectedBounds.y + selectedBounds.height / 2;
                                return (
                                    <g key={handle}>
                                        <rect
                                            data-handle={handle}
                                            {...(line ? { x: x - handleReach, y: y - handleReach, width: handleReach * 2, height: handleReach * 2 } : handleArea(selectedBounds, handle, handleReach))}
                                            fill="transparent"
                                            style={{ cursor: line ? 'crosshair' : `${handle}-resize` }}
                                        />
                                        <rect
                                            x={x - handleSize / 2}
                                            y={y - handleSize / 2}
                                            width={handleSize}
                                            height={handleSize}
                                            fill="#fff"
                                            stroke="#1f49ff"
                                            pointerEvents="none"
                                        />
                                    </g>
                                );
                            })}
                        </g>
                    )}
                </svg>

                {editingTextId && selected?.kind === 'text' && selected.id === editingTextId && (
                    <textarea
                        aria-label="Text" className="absolute resize-none bg-white/90 text-black outline-2 outline-offset-0 outline-[#1f49ff]"
                        style={{
                            left: selected.x * zoom,
                            top: selected.y * zoom,
                            width: selected.width * zoom,
                            height: selected.height * zoom,
                            padding: 0,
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
                        onChange={(event) => onWrite(selected.id, event.target.value)}
                        // Taking the focus away closes the box.
                        onKeyDown={(event) => { if (event.key === 'Escape') focusItem(selected.id, true); }}
                        onBlur={() => onEditingText(null)}
                    />
                )}
                {children}
            </div>
        </div>
    );
};

export default EditCanvas;
