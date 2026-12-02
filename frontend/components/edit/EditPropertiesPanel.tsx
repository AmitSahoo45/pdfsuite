'use client';

import { Trash2 } from 'lucide-react';

import type { OverlayObject, TextAlign } from '@/types/editOverlay';

interface EditPropertiesPanelProps {
    selected: OverlayObject | null;
    onChange: (id: string, patch: Partial<OverlayObject>) => void;
    onDelete: () => void;
}

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
    <label className="flex flex-col gap-1 text-xs font-medium text-gray-600">
        {label}
        {children}
    </label>
);

const inputClass = 'rounded-md border border-gray-200 px-2 py-1 text-sm font-normal text-gray-800';

const EditPropertiesPanel: React.FC<EditPropertiesPanelProps> = ({ selected, onChange, onDelete }) => {
    if (!selected) {
        return (
            <aside className="hidden w-64 shrink-0 border-l bg-white p-4 text-sm text-gray-400 lg:block">
                Select an object to edit its properties.
            </aside>
        );
    }

    const patch = (next: Partial<OverlayObject>) => onChange(selected.id, next);

    return (
        <aside className="w-full shrink-0 border-t bg-white p-4 lg:w-64 lg:border-l lg:border-t-0">
            <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold capitalize text-gray-800">{selected.kind}</h3>
                <button
                    type="button"
                    onClick={onDelete}
                    className="rounded-md p-1.5 text-gray-500 hover:bg-red-50 hover:text-red-600"
                    title="Delete"
                >
                    <Trash2 className="h-4 w-4" />
                </button>
            </div>

            <div className="space-y-3">
                {'color' in selected && selected.kind !== 'highlight' && selected.kind !== 'whiteout' && (
                    <Field label="Color">
                        <input
                            type="color"
                            className="h-8 w-full cursor-pointer"
                            value={selected.color}
                            onChange={(event) => patch({ color: event.target.value } as Partial<OverlayObject>)}
                        />
                    </Field>
                )}

                {(selected.kind === 'highlight' || selected.kind === 'whiteout') && (
                    <Field label="Color">
                        <input
                            type="color"
                            className="h-8 w-full cursor-pointer"
                            value={selected.color}
                            onChange={(event) => patch({ color: event.target.value })}
                        />
                    </Field>
                )}

                {(selected.kind === 'rect' || selected.kind === 'ellipse' || selected.kind === 'line' || selected.kind === 'arrow' || selected.kind === 'ink') && (
                    <Field label="Stroke">
                        <input
                            type="color"
                            className="h-8 w-full cursor-pointer"
                            value={selected.stroke}
                            onChange={(event) => patch({ stroke: event.target.value } as Partial<OverlayObject>)}
                        />
                    </Field>
                )}

                {(selected.kind === 'rect' || selected.kind === 'ellipse') && (
                    <div className="flex flex-col gap-1.5 text-xs font-medium text-gray-600">
                        <label className="flex items-center justify-between">
                            <span>Fill</span>
                            <span className="flex items-center gap-1.5 font-normal text-gray-500">
                                <input
                                    type="checkbox"
                                    checked={selected.fill !== null}
                                    onChange={(event) => patch({
                                        fill: event.target.checked ? '#ffffff' : null,
                                    } as Partial<OverlayObject>)}
                                />
                                {selected.fill !== null ? 'Enabled' : 'None'}
                            </span>
                        </label>
                        {selected.fill !== null && (
                            <input
                                type="color"
                                className="h-8 w-full cursor-pointer"
                                value={selected.fill}
                                onChange={(event) => patch({ fill: event.target.value } as Partial<OverlayObject>)}
                            />
                        )}
                    </div>
                )}

                {selected.kind === 'text' && (
                    <>
                        <Field label="Size">
                            <input
                                type="number"
                                min={8}
                                max={96}
                                className={inputClass}
                                value={selected.fontSize}
                                onChange={(event) => patch({ fontSize: Number(event.target.value) || 16 })}
                            />
                        </Field>
                        <Field label="Align">
                            <select
                                className={inputClass}
                                value={selected.align}
                                onChange={(event) => patch({ align: event.target.value as TextAlign })}
                            >
                                <option value="left">Left</option>
                                <option value="center">Center</option>
                                <option value="right">Right</option>
                            </select>
                        </Field>
                        <label className="flex items-center gap-2 text-xs font-medium text-gray-600">
                            <input
                                type="checkbox"
                                checked={selected.bold}
                                onChange={(event) => patch({ bold: event.target.checked })}
                            />
                            Bold
                        </label>
                    </>
                )}

                {'strokeWidth' in selected && (
                    <Field label="Stroke width">
                        <input
                            type="number"
                            min={1}
                            max={24}
                            className={inputClass}
                            value={selected.strokeWidth}
                            onChange={(event) => patch({ strokeWidth: Number(event.target.value) || 1 })}
                        />
                    </Field>
                )}

                <Field label="Opacity">
                    <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={selected.opacity}
                        onChange={(event) => patch({ opacity: Number(event.target.value) })}
                    />
                </Field>

                {selected.kind !== 'ink' && selected.kind !== 'line' && selected.kind !== 'arrow' && selected.kind !== 'highlight' && selected.kind !== 'whiteout' && (
                    <Field label="Rotation">
                        <input
                            type="number"
                            min={-180}
                            max={180}
                            className={inputClass}
                            value={Math.round(selected.rotation)}
                            onChange={(event) => patch({ rotation: Number(event.target.value) || 0 })}
                        />
                    </Field>
                )}
            </div>
        </aside>
    );
};

export default EditPropertiesPanel;
