'use client';

import React, { useMemo } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { RotateCw, X } from 'lucide-react';

import { Card } from '@/components/ui/card';
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@/components/ui/tooltip';
import { computeImagePagePlacement } from '@/lib/imageToPdfLayout';
import { formatByteSize } from '@/lib/toolSummary';
import type { ImageFileMeta, ImagePageLayoutOptions } from '@/types/imageToPdf';

interface ImageFileCardProps {
    file: ImageFileMeta;
    pageNumber: number;
    layout: ImagePageLayoutOptions;
    disabled?: boolean;
    onRotate?: (id: string) => void;
    onRemove?: (id: string) => void;
}

const FRAME_MAX_WIDTH = 128;
const FRAME_MAX_HEIGHT = 104;

/** Keeps Enter/Space on a button from reaching the dnd-kit keyboard sensor on the card. */
const stopKeyboardDrag = (event: React.KeyboardEvent) => event.stopPropagation();

const ImageFileCard: React.FC<ImageFileCardProps> = ({
    file,
    pageNumber,
    layout,
    disabled = false,
    onRotate,
    onRemove,
}) => {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id: file.id, disabled });

    const dndStyle: React.CSSProperties = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        zIndex: isDragging ? 100 : 'auto',
        touchAction: 'manipulation',
    };

    // Same placement function the PDF service uses, so the frame is a true page preview.
    const preview = useMemo(() => {
        const placement = computeImagePagePlacement({
            imageWidth: file.width,
            imageHeight: file.height,
            rotation: file.rotation,
            pageSize: layout.pageSize,
            orientation: layout.orientation,
            margin: layout.margin,
            fitMode: layout.fitMode,
        });
        const scale = Math.min(
            FRAME_MAX_WIDTH / placement.pageWidth,
            FRAME_MAX_HEIGHT / placement.pageHeight
        );
        // PDF origin is bottom-left; CSS origin is top-left.
        const toCss = (rect: { x: number; y: number; width: number; height: number }) => ({
            left: rect.x * scale,
            top: (placement.pageHeight - rect.y - rect.height) * scale,
            width: rect.width * scale,
            height: rect.height * scale,
        });
        const content = toCss(placement.contentRect);
        const box = toCss(placement.box);
        return {
            rotation: placement.rotation,
            frame: { width: placement.pageWidth * scale, height: placement.pageHeight * scale },
            content,
            box: {
                left: box.left - content.left,
                top: box.top - content.top,
                width: box.width,
                height: box.height,
            },
        };
    }, [file.height, file.rotation, file.width, layout.fitMode, layout.margin, layout.orientation, layout.pageSize]);

    const quarterTurn = preview.rotation === 90 || preview.rotation === 270;
    const imageStyle: React.CSSProperties = quarterTurn
        ? {
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: preview.box.height,
            height: preview.box.width,
            maxWidth: 'none',
            transform: `translate(-50%, -50%) rotate(${preview.rotation}deg)`,
        }
        : {
            width: '100%',
            height: '100%',
            maxWidth: 'none',
            transform: preview.rotation ? `rotate(${preview.rotation}deg)` : undefined,
        };

    const pagesLabel = file.pages > 1 ? `${file.pages} pages` : null;

    return (
        <div ref={setNodeRef} style={dndStyle} {...attributes} {...listeners}>
            <TooltipProvider delayDuration={100}>
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Card className="relative w-[150px] select-none overflow-hidden rounded-lg border bg-white shadow-sm">
                            <span className="absolute top-1.5 left-1.5 z-10 rounded bg-stone-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                #{pageNumber}
                            </span>

                            <div className="absolute top-1 right-1 z-10 flex flex-col gap-1">
                                <button
                                    type="button"
                                    disabled={disabled}
                                    onClick={() => onRotate?.(file.id)}
                                    onPointerDownCapture={(e) => e.stopPropagation()}
                                    onMouseDownCapture={(e) => e.stopPropagation()}
                                    onTouchStartCapture={(e) => e.stopPropagation()}
                                    onKeyDown={stopKeyboardDrag}
                                    className="rounded-full bg-white/90 p-1 text-stone-700 shadow hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                                    aria-label={`Rotate ${file.name} clockwise`}
                                    title="Rotate clockwise"
                                >
                                    <RotateCw className="h-3.5 w-3.5" />
                                </button>
                                <button
                                    type="button"
                                    disabled={disabled}
                                    onClick={() => onRemove?.(file.id)}
                                    onPointerDownCapture={(e) => e.stopPropagation()}
                                    onMouseDownCapture={(e) => e.stopPropagation()}
                                    onTouchStartCapture={(e) => e.stopPropagation()}
                                    onKeyDown={stopKeyboardDrag}
                                    className="rounded-full bg-white/90 p-1 text-stone-700 shadow hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                                    aria-label={`Remove ${file.name}`}
                                    title="Remove"
                                >
                                    <X className="h-3.5 w-3.5" />
                                </button>
                            </div>

                            <div className="flex h-[118px] w-full items-center justify-center bg-stone-100">
                                <div
                                    className="relative bg-white shadow-sm ring-1 ring-stone-300 transition-[width,height] duration-200"
                                    style={preview.frame}
                                    aria-hidden="true"
                                >
                                    <div className="absolute overflow-hidden" style={preview.content}>
                                        <div className="absolute" style={preview.box}>
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                                src={file.previewImageUrl}
                                                alt=""
                                                draggable={false}
                                                className="block select-none transition-transform duration-200 ease-in-out"
                                                style={imageStyle}
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <div className="px-2 py-1.5 text-center">
                                <p className="truncate text-xs font-medium text-gray-700">
                                    {file.name}
                                </p>
                                <p className="text-[10px] text-gray-400">
                                    {file.width} × {file.height}
                                    {pagesLabel ? ` • ${pagesLabel}` : ''}
                                </p>
                            </div>
                        </Card>
                    </TooltipTrigger>

                    <TooltipContent
                        side="bottom"
                        align="center"
                        sideOffset={5}
                        className="rounded bg-muted-foreground px-2 py-1 text-xs font-medium text-background shadow"
                    >
                        {file.width} × {file.height} px • {formatByteSize(file.size)}
                        {pagesLabel ? ` • ${pagesLabel}` : ''}
                    </TooltipContent>
                </Tooltip>
            </TooltipProvider>
        </div>
    );
};

export default ImageFileCard;
