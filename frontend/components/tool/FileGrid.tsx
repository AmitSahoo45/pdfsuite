'use client';

import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { FileText, Plus, RotateCw, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import Button from '@/components/ui/button';
import { count, formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FileActions, ToolFile } from '@/types/workspace';

const LockedCard = ({ file, actions, keepsLocked }: { file: ToolFile; actions: FileActions; keepsLocked: boolean }) => {
    const [password, setPassword] = useState('');
    const [state, setState] = useState<'idle' | 'busy' | 'wrong'>('idle');
    const limits = file.problem === 'limits';

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setState('busy');
        if (!(await actions.unlock(file.id, password))) setState('wrong');
    };

    if (keepsLocked && limits) return <p className="text-[0.95rem]">Limits on editing. No password needed.</p>;
    if (keepsLocked) return (
        <input
            type="password" autoComplete="off" aria-label={`Password for ${file.name}`} placeholder="Its password" value={file.password} onChange={(event) => actions.setPassword(file.id, event.target.value)}
            className="min-h-10 w-full rounded-md border-2 border-rule-strong bg-sheet px-2.5 focus:border-ink focus:outline-none"
        />
    );
    return (
        <form onSubmit={submit} className="space-y-1.5">
            <p className="text-[0.95rem]">{limits ? 'This PDF has limits on editing. Continue only if you may change it.' : 'This PDF has a password.'}</p>
            {!limits && (
                <input
                    type="password" autoComplete="off" aria-label={`Password for ${file.name}`} value={password} aria-invalid={state === 'wrong'}
                    onChange={(event) => { setPassword(event.target.value); setState('idle'); }}
                    className="min-h-10 w-full rounded-md border-2 border-rule-strong bg-sheet px-2.5 focus:border-ink focus:outline-none aria-[invalid=true]:border-danger"
                />
            )}
            {state === 'wrong' && <p role="alert" className="text-[0.95rem] text-danger">{limits ? 'The limits could not be removed.' : 'That password does not open it.'}</p>}
            <Button type="submit" size="sm" className="w-full" disabled={state === 'busy' || (!limits && !password)}>{state === 'busy' ? 'Opening' : limits ? 'Remove the limits' : 'Open'}</Button>
        </form>
    );
};

interface CardProps {
    file: ToolFile;
    index: number;
    actions: FileActions;
    sortable: boolean;
    canRotate: boolean;
    keepsLocked: boolean;
    total: number;
}

const FileCard = ({ file, index, actions, sortable, canRotate, keepsLocked, total }: CardProps) => {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: file.id, disabled: !sortable });
    const turned = file.rotation % 180 !== 0;
    return (
        <li
            ref={setNodeRef}
            style={{ transform: CSS.Transform.toString(transform), transition }}
            className={cn('relative flex flex-col bg-sheet text-ink', isDragging && 'z-10 rotate-1')}
        >
            <div
                {...(sortable ? { ...attributes, ...listeners } : {})}
                aria-label={sortable ? `${file.name}, position ${index + 1} of ${total}. Drag to change the order.` : undefined}
                className={cn('flex h-44 items-center justify-center overflow-hidden bg-well p-3', sortable && 'cursor-grab touch-manipulation active:cursor-grabbing')}
            >
                {file.preview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={file.preview} alt="" draggable={false} className="max-h-full max-w-full bg-white transition-transform" style={{ transform: `rotate(${file.rotation}deg) scale(${turned ? 0.78 : 1})` }} />
                ) : file.status === 'reading' ? <span className="h-32 w-24 animate-pulse bg-rule" /> : <FileText className="size-14 text-ink-faint" strokeWidth={1.4} aria-hidden="true" />}
            </div>
            <div className="flex-1 space-y-1.5 p-3">
                <p className="line-clamp-2 break-words font-semibold leading-snug" title={file.name}>{file.name}</p>
                <p className="text-[0.95rem] text-ink-soft">{[file.pages && count(file.pages, 'page'), formatBytes(file.size)].filter(Boolean).join(', ')}</p>
                {file.status === 'locked' && <LockedCard file={file} actions={actions} keepsLocked={keepsLocked} />}
                {file.status === 'broken' && <p role="alert" className="text-[0.95rem] text-danger">{file.problem}</p>}
            </div>
            <div className="absolute right-1.5 top-1.5 flex gap-1">
                {canRotate && file.preview && (
                    <button type="button" onClick={() => actions.rotate(file.id)} aria-label={`Turn ${file.name}`} title="Turn" className="flex size-9 items-center justify-center rounded-md bg-sheet hover:bg-rule">
                        <RotateCw className="size-4.5" aria-hidden="true" />
                    </button>
                )}
                <button type="button" onClick={() => actions.remove(file.id)} aria-label={`Remove ${file.name}`} title="Remove" className="flex size-9 items-center justify-center rounded-md bg-sheet hover:bg-danger-soft hover:text-danger">
                    <X className="size-4.5" aria-hidden="true" />
                </button>
            </div>
        </li>
    );
};

const FileGrid = ({ files, actions, canSort = false, canRotate = false, keepsLocked = false, canAdd }: { files: ToolFile[]; actions: FileActions; canSort?: boolean; canRotate?: boolean; keepsLocked?: boolean; canAdd: boolean }) => {
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );
    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return;
        actions.move(files.findIndex(({ id }) => id === active.id), files.findIndex(({ id }) => id === over.id));
    };
    const sortable = canSort && files.length > 1;
    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={files.map(({ id }) => id)} strategy={rectSortingStrategy}>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] sm:gap-4">
                    {files.map((file, index) => (
                        <FileCard key={file.id} file={file} index={index} total={files.length} actions={actions} sortable={sortable} canRotate={canRotate} keepsLocked={keepsLocked} />
                    ))}
                    {canAdd && (
                        <li>
                            <button type="button" onClick={actions.open} className="flex h-full min-h-44 w-full flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-on-band/50 font-semibold text-on-band hover:border-on-band">
                                <Plus className="size-7" aria-hidden="true" />
                                Add more
                            </button>
                        </li>
                    )}
                </ul>
            </SortableContext>
        </DndContext>
    );
};

export default FileGrid;
