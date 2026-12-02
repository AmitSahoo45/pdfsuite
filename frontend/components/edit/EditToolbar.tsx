'use client';

import {
    ArrowUpRight,
    Highlighter,
    ImagePlus,
    Minus,
    MousePointer2,
    Pencil,
    Redo2,
    Square,
    Circle,
    Type,
    Undo2,
    ZoomIn,
    ZoomOut,
    Eraser,
    Replace,
} from 'lucide-react';

import type { EditTool } from '@/types/editOverlay';

interface EditToolbarProps {
    tool: EditTool;
    onToolChange: (tool: EditTool) => void;
    zoom: number;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onFitWidth: () => void;
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
    onReplace: () => void;
    onPickImage: () => void;
    disabled?: boolean;
}

const TOOLS: Array<{ id: EditTool; label: string; icon: typeof Type }> = [
    { id: 'select', label: 'Select', icon: MousePointer2 },
    { id: 'text', label: 'Text', icon: Type },
    { id: 'image', label: 'Image', icon: ImagePlus },
    { id: 'rect', label: 'Rectangle', icon: Square },
    { id: 'ellipse', label: 'Ellipse', icon: Circle },
    { id: 'line', label: 'Line', icon: Minus },
    { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
    { id: 'ink', label: 'Draw', icon: Pencil },
    { id: 'highlight', label: 'Highlight', icon: Highlighter },
    { id: 'whiteout', label: 'Whiteout', icon: Eraser },
];

const EditToolbar: React.FC<EditToolbarProps> = ({
    tool,
    onToolChange,
    zoom,
    onZoomIn,
    onZoomOut,
    onFitWidth,
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    onReplace,
    onPickImage,
    disabled,
}) => {
    return (
        <div className="flex flex-wrap items-center gap-2 border-b bg-white px-3 py-2">
            <div className="flex flex-wrap items-center gap-1">
                {TOOLS.map(({ id, label, icon: Icon }) => (
                    <button
                        key={id}
                        type="button"
                        title={label}
                        disabled={disabled}
                        onClick={() => {
                            if (id === 'image') {
                                onPickImage();
                                return;
                            }
                            onToolChange(id);
                        }}
                        className={`rounded-lg p-2 text-gray-600 transition hover:bg-gray-100 disabled:opacity-50 ${tool === id ? 'bg-red-50 text-red-600' : ''}`}
                    >
                        <Icon className="h-4 w-4" />
                    </button>
                ))}
            </div>

            <div className="mx-1 hidden h-6 w-px bg-gray-200 sm:block" />

            <button type="button" title="Undo" disabled={disabled || !canUndo} onClick={onUndo} className="rounded-lg p-2 text-gray-600 hover:bg-gray-100 disabled:opacity-40">
                <Undo2 className="h-4 w-4" />
            </button>
            <button type="button" title="Redo" disabled={disabled || !canRedo} onClick={onRedo} className="rounded-lg p-2 text-gray-600 hover:bg-gray-100 disabled:opacity-40">
                <Redo2 className="h-4 w-4" />
            </button>

            <div className="mx-1 hidden h-6 w-px bg-gray-200 sm:block" />

            <button type="button" title="Zoom out" disabled={disabled} onClick={onZoomOut} className="rounded-lg p-2 text-gray-600 hover:bg-gray-100 disabled:opacity-50">
                <ZoomOut className="h-4 w-4" />
            </button>
            <span className="min-w-12 text-center text-xs font-medium text-gray-500">
                {Math.round(zoom * 100)}%
            </span>
            <button type="button" title="Zoom in" disabled={disabled} onClick={onZoomIn} className="rounded-lg p-2 text-gray-600 hover:bg-gray-100 disabled:opacity-50">
                <ZoomIn className="h-4 w-4" />
            </button>
            <button
                type="button"
                disabled={disabled}
                onClick={onFitWidth}
                className="rounded-lg px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100 disabled:opacity-50"
            >
                Fit
            </button>

            <button
                type="button"
                disabled={disabled}
                onClick={onReplace}
                className="ml-auto flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
                <Replace className="h-3.5 w-3.5" />
                Replace PDF
            </button>
        </div>
    );
};

export default EditToolbar;
