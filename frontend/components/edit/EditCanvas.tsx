'use client';

import React, { useEffect, useRef } from 'react';

import type { Point } from '@/lib/editCoords';
import { TEXT_LINE_HEIGHT, wrapOverlayContent } from '@/lib/editTextWrap';
import {
    getOverlayBounds,
    hitTestOverlay,
    moveOverlay,
    resizeOverlay,
    type ResizeHandle,
} from '@/lib/editOverlayUtils';
import { uuid } from '@/lib/utils';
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

const HANDLE_SIZE = 8;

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
            stroke: '#111827',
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
            color: '#111827',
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
            stroke: '#111827',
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

const OverlayShape: React.FC<{
    overlay: OverlayObject;
    imageUrls: Record<string, string>;
    selected: boolean;
}> = ({ overlay, imageUrls, selected }) => {
    const common = {
        opacity: overlay.opacity,
        transform: overlay.rotation
            ? `rotate(${overlay.rotation} ${getOverlayBounds(overlay).x + (getOverlayBounds(overlay).width / 2)} ${getOverlayBounds(overlay).y + (getOverlayBounds(overlay).height / 2)})`
            : undefined,
    };

    if (overlay.kind === 'text') {
        return (
            <g {...common}>
                <rect
                    x={overlay.x}
                    y={overlay.y}
                    width={overlay.width}
                    height={overlay.height}
                    fill={selected ? 'rgba(239,68,68,0.06)' : 'transparent'}
                    stroke={selected ? '#ef4444' : 'transparent'}
                />
                <text
                    fill={overlay.color}
                    fontSize={overlay.fontSize}
                    fontWeight={overlay.bold ? 700 : 400}
                    fontFamily="Noto Sans, Montserrat, sans-serif"
                    textAnchor={overlay.align === 'center' ? 'middle' : overlay.align === 'right' ? 'end' : 'start'}
                >
                    {wrapOverlayContent(overlay.content || 'Text', overlay.width, overlay.fontSize, overlay.bold).map((line, index) => {
                        const x = overlay.align === 'center'
                            ? overlay.x + overlay.width / 2
                            : overlay.align === 'right'
                                ? overlay.x + overlay.width - 4
                                : overlay.x + 4;
                        return (
                            <tspan
                                key={`${overlay.id}-${index}`}
                                x={x}
                                y={overlay.y + overlay.fontSize + (index * overlay.fontSize * TEXT_LINE_HEIGHT)}
                            >
                                {line}
                            </tspan>
                        );
                    })}
                </text>
            </g>
        );
    }

    if (overlay.kind === 'image') {
        const href = imageUrls[overlay.imageId];
        if (!href)
            return null;
        return (
            <image
                href={href}
                x={overlay.x}
                y={overlay.y}
                width={overlay.width}
                height={overlay.height}
                opacity={overlay.opacity}
                transform={common.transform}
            />
        );
    }

    if (overlay.kind === 'rect') {
        return (
            <rect
                x={overlay.x}
                y={overlay.y}
                width={overlay.width}
                height={overlay.height}
                fill={overlay.fill || 'none'}
                stroke={overlay.stroke}
                strokeWidth={overlay.strokeWidth}
                {...common}
            />
        );
    }

    if (overlay.kind === 'ellipse') {
        return (
            <ellipse
                cx={overlay.x + overlay.width / 2}
                cy={overlay.y + overlay.height / 2}
                rx={overlay.width / 2}
                ry={overlay.height / 2}
                fill={overlay.fill || 'none'}
                stroke={overlay.stroke}
                strokeWidth={overlay.strokeWidth}
                {...common}
            />
        );
    }

    if (overlay.kind === 'line' || overlay.kind === 'arrow') {
        const markerId = `arrow-${overlay.id}`;
        return (
            <g opacity={overlay.opacity}>
                {overlay.kind === 'arrow' && (
                    <defs>
                        <marker id={markerId} markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                            <polygon points="0 0, 8 3, 0 6" fill={overlay.stroke} />
                        </marker>
                    </defs>
                )}
                <line
                    x1={overlay.x1}
                    y1={overlay.y1}
                    x2={overlay.x2}
                    y2={overlay.y2}
                    stroke={overlay.stroke}
                    strokeWidth={overlay.strokeWidth}
                    strokeLinecap="round"
                    markerEnd={overlay.kind === 'arrow' ? `url(#${markerId})` : undefined}
                />
            </g>
        );
    }

    if (overlay.kind === 'ink') {
        const d = overlay.points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');
        return (
            <path
                d={d}
                fill="none"
                stroke={overlay.stroke}
                strokeWidth={overlay.strokeWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={overlay.opacity}
            />
        );
    }

    if (overlay.kind === 'highlight' || overlay.kind === 'whiteout') {
        return (
            <rect
                x={overlay.x}
                y={overlay.y}
                width={overlay.width}
                height={overlay.height}
                fill={overlay.color}
                opacity={overlay.opacity}
                transform={common.transform}
            />
        );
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
}) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const dragRef = useRef<DragState | null>(null);
    const overlaysRef = useRef(overlays);

    useEffect(() => {
        overlaysRef.current = overlays;
    }, [overlays]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !layout)
            return;
        const controller = new AbortController();
        (async () => {
            try {
                await renderPage(layout.pageIndex, canvas, zoom, controller.signal);
            } catch (error) {
                if (!controller.signal.aborted)
                    console.error('Failed to render PDF page:', error);
            }
        })();
        return () => {
            controller.abort();
        };
    }, [layout, renderPage, zoom]);

    if (!layout) {
        return (
            <div className="flex flex-1 items-center justify-center text-sm text-gray-400">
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
                stroke: '#111827',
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

        if (tool !== 'select' && tool !== 'image' && drag.overlayId)
            onSelect(drag.overlayId);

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
    const cursor = tool === 'select' ? 'default' : 'crosshair';

    return (
        <div className="relative flex-1 overflow-auto bg-stone-100">
            <div
                className="relative mx-auto my-4 shadow-lg"
                style={{ width: layout.width * zoom, height: layout.height * zoom }}
            >
                <canvas ref={canvasRef} className="absolute inset-0 h-full w-full bg-white" />
                <svg
                    ref={svgRef}
                    className="absolute inset-0 h-full w-full touch-none"
                    viewBox={`0 0 ${layout.width} ${layout.height}`}
                    style={{ cursor }}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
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
                                stroke="#ef4444"
                                strokeDasharray="4 3"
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
                                        x={x - HANDLE_SIZE / 2}
                                        y={y - HANDLE_SIZE / 2}
                                        width={HANDLE_SIZE}
                                        height={HANDLE_SIZE}
                                        fill="#fff"
                                        stroke="#ef4444"
                                        style={{ cursor: `${handle}-resize` }}
                                    />
                                );
                            })}
                        </g>
                    )}
                </svg>

                {editingTextId && selected?.kind === 'text' && selected.id === editingTextId && (
                    <textarea
                        className="absolute resize-none border border-red-400 bg-white/90 p-1 text-gray-900 outline-none"
                        style={{
                            left: selected.x * zoom,
                            top: selected.y * zoom,
                            width: selected.width * zoom,
                            height: selected.height * zoom,
                            fontSize: selected.fontSize * zoom,
                            color: selected.color,
                            fontWeight: selected.bold ? 700 : 400,
                            textAlign: selected.align,
                        }}
                        value={selected.content}
                        autoFocus
                        onChange={(event) => onLiveUpdate(selected.id, { ...selected, content: event.target.value })}
                        onBlur={() => onEditingText(null)}
                    />
                )}
            </div>
        </div>
    );
};

export default EditCanvas;
