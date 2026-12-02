'use client';

import React from 'react';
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
import { formatByteSize } from '@/lib/toolSummary';
import type { ImageFileMeta } from '@/types/imageToPdf';

interface ImageFileCardProps {
    file: ImageFileMeta;
    pageNumber: number;
    onRotate?: (id: string) => void;
    onRemove?: (id: string) => void;
}

const ImageFileCard: React.FC<ImageFileCardProps> = ({
    file,
    pageNumber,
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
    } = useSortable({ id: file.id });

    const dndStyle = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        zIndex: isDragging ? 100 : 'auto',
        touchAction: 'none',
    };

    const isQuarterTurn = file.rotation % 180 !== 0;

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
                                    onClick={() => onRotate?.(file.id)}
                                    onPointerDownCapture={(e) => e.stopPropagation()}
                                    className="rounded-full bg-white/90 p-1 text-stone-700 shadow hover:bg-white"
                                    aria-label={`Rotate ${file.name}`}
                                >
                                    <RotateCw className="h-3.5 w-3.5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => onRemove?.(file.id)}
                                    onPointerDownCapture={(e) => e.stopPropagation()}
                                    className="rounded-full bg-white/90 p-1 text-stone-700 shadow hover:bg-red-50 hover:text-red-600"
                                    aria-label={`Remove ${file.name}`}
                                >
                                    <X className="h-3.5 w-3.5" />
                                </button>
                            </div>

                            <div className="flex h-[110px] w-full items-center justify-center overflow-hidden bg-stone-100 p-2">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                    src={file.previewImageUrl}
                                    alt={`Preview of ${file.name}`}
                                    className="max-h-full max-w-full object-contain transition-transform duration-200 ease-in-out"
                                    style={{
                                        transform: `rotate(${file.rotation}deg)${isQuarterTurn ? ' scale(0.78)' : ''}`,
                                    }}
                                />
                            </div>

                            <div className="px-2 py-1.5 text-center">
                                <p className="truncate text-xs font-medium text-gray-700">
                                    {file.name}
                                </p>
                                <p className="text-[10px] text-gray-400">
                                    {file.width} × {file.height}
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
                    </TooltipContent>
                </Tooltip>
            </TooltipProvider>
        </div>
    );
};

export default ImageFileCard;
