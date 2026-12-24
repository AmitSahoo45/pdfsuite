'use client';

import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { FileText, Plus, RotateCw, X } from 'lucide-react';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';

import Button from '@/components/ui/button';
import { announce } from '@/lib/announce';
import { dragMessages, movedTo } from '@/lib/dragMessages';
import { focusCard } from '@/lib/focusCard';
import { focusWhenLost } from '@/lib/focusWhenLost';
import { count, formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FileActions, ToolFile } from '@/types/workspace';

import MoveButtons from './MoveButtons';

const LockedCard = ({ file, actions, keepsLocked }: { file: ToolFile; actions: FileActions; keepsLocked: boolean }) => {
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const form = useRef<HTMLFormElement>(null);
    const errorId = useId();
    const limits = file.problem === 'limits';

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        const wrong = await actions.unlock(file.id, password);
        if (!wrong) {
            announce(`${file.name} opened.`);
            return;
        }
        setBusy(false);
        setProblem(wrong);
        // The button was off for a moment and lost the focus.
        requestAnimationFrame(() => focusWhenLost(form.current?.querySelector<HTMLElement>('input, button')));
    };

    if (keepsLocked && limits) return <p className="text-[0.95rem]">Limits on editing. No password needed.</p>;
    if (keepsLocked) return (
        <input
            type="password" autoComplete="off" aria-label={`Password for ${file.name}`} placeholder="Its password" value={file.password} onChange={(event) => actions.setPassword(file.id, event.target.value)}
            className="min-h-10 w-full rounded-md border-2 border-rule-strong bg-sheet px-2.5 focus:border-ink focus:outline-none"
        />
    );
    return (
        <form ref={form} onSubmit={submit} className="space-y-1.5">
            <p className="text-[0.95rem]">{limits ? 'This PDF has limits on editing. Continue only if you may change it.' : 'This PDF has a password.'}</p>
            {!limits && (
                <input
                    type="password" autoComplete="off" aria-label={`Password for ${file.name}`} value={password} aria-invalid={problem !== null} aria-describedby={problem ? errorId : undefined}
                    onChange={(event) => { setPassword(event.target.value); setProblem(null); }}
                    className="min-h-10 w-full rounded-md border-2 border-rule-strong bg-sheet px-2.5 focus:border-ink focus:outline-none aria-[invalid=true]:border-danger"
                />
            )}
            {problem && <p id={errorId} role="alert" className="text-[0.95rem] text-danger">{problem}</p>}
            <Button type="submit" size="sm" className="w-full" disabled={busy || (!limits && !password)}>{busy ? 'Opening' : limits ? 'Remove the limits' : 'Open'}</Button>
        </form>
    );
};

const BrokenCard = ({ file, actions }: { file: ToolFile; actions: FileActions }) => {
    const [busy, setBusy] = useState(false);
    const card = useRef<HTMLDivElement>(null);

    const repair = async () => {
        setBusy(true);
        if (await actions.repair(file.id)) {
            announce(`${file.name} repaired.`);
            return;
        }
        setBusy(false);
        // The button was off for a moment, and it goes when another try would not help.
        requestAnimationFrame(() => focusWhenLost(card.current?.querySelector('button') ?? card.current?.closest('li')?.querySelector<HTMLElement>('[data-remove]')));
    };

    return (
        <div ref={card} className="space-y-1.5">
            <p role="alert" className="text-[0.95rem] text-danger">{file.problem}</p>
            {file.mayRepair && <Button look="secondary" size="sm" className="w-full" disabled={busy} onClick={repair}>{busy ? 'Repairing' : 'Repair this file'}</Button>}
        </div>
    );
};

interface CardProps {
    file: ToolFile;
    index: number;
    actions: FileActions;
    sortable: boolean;
    canRotate: boolean;
    keepsLocked: boolean;
    note: string | null;
    total: number;
    onMove: (by: -1 | 1) => void;
    onRemove: () => void;
}

const iconButton = 'absolute right-1.5 flex size-9 items-center justify-center rounded-md bg-sheet pointer-coarse:size-11';

const FileCard = ({ file, index, actions, sortable, canRotate, keepsLocked, note, total, onMove, onRemove }: CardProps) => {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: file.id, disabled: !sortable });
    const turned = file.rotation % 180 !== 0;
    return (
        <li
            ref={setNodeRef}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            className={cn('relative flex flex-col bg-sheet text-ink', isDragging && 'z-10 rotate-1')}
        >
            <div className="relative">
                <div
                    {...(sortable ? { ...attributes, ...listeners } : {})}
                    aria-label={sortable ? `${file.name}, position ${index + 1} of ${total}` : undefined}
                    className={cn('flex h-44 items-center justify-center overflow-hidden bg-well p-3', sortable && 'cursor-grab touch-manipulation active:cursor-grabbing')}
                >
                    {file.preview ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={file.preview} alt="" draggable={false} className="max-h-full max-w-full bg-white transition-transform" style={{ transform: `rotate(${file.rotation}deg) scale(${turned ? 0.78 : 1})` }} />
                    ) : file.status === 'reading' ? <span className="h-32 w-24 animate-pulse bg-rule" /> : <FileText className="size-14 text-ink-faint" strokeWidth={1.4} aria-hidden="true" />}
                </div>
                <button type="button" data-remove onClick={onRemove} aria-label={`Remove ${file.name}`} title="Remove" className={cn(iconButton, 'top-1.5 hover:bg-danger-soft hover:text-danger')}>
                    <X className="size-4.5" aria-hidden="true" />
                </button>
                {canRotate && file.preview && (
                    <button type="button" onClick={() => { actions.rotate(file.id); announce(`${file.name} turned.`); }} aria-label={`Turn ${file.name}`} title="Turn" className={cn(iconButton, 'bottom-1.5 hover:bg-rule')}>
                        <RotateCw className="size-4.5" aria-hidden="true" />
                    </button>
                )}
            </div>
            <div className="flex-1 space-y-1.5 p-3">
                <p className="line-clamp-2 break-words font-semibold leading-snug" title={file.name}>{file.name}</p>
                <div className="flex items-center">
                    <p className="mr-auto min-w-0 text-[0.95rem] text-ink-soft">{[file.pages && count(file.pages, 'page'), formatBytes(file.size)].filter(Boolean).join(', ')}</p>
                    {sortable && <div className="-my-1 -mr-2"><MoveButtons name={file.name} first={index === 0} last={index === total - 1} onMove={onMove} /></div>}
                </div>
                {file.status === 'locked' && <LockedCard file={file} actions={actions} keepsLocked={keepsLocked} />}
                {file.status === 'broken' && <BrokenCard file={file} actions={actions} />}
                {note && <p className="text-[0.95rem] text-danger">{note}</p>}
            </div>
        </li>
    );
};

interface FileGridProps {
    files: ToolFile[];
    actions: FileActions;
    canSort?: boolean;
    canRotate?: boolean;
    keepsLocked?: boolean;
    canAdd: boolean;
    /** What is wrong with a file apart from the file itself. */
    noteOf?: (file: ToolFile) => string | null;
}

const FileGrid = ({ files, actions, canSort = false, canRotate = false, keepsLocked = false, canAdd, noteOf }: FileGridProps) => {
    const sensors = useSensors(
        useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );
    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return;
        actions.move(files.findIndex(({ id }) => id === active.id), files.findIndex(({ id }) => id === over.id));
    };
    const now = useRef(files);
    now.current = files;
    const accessibility = useMemo(() => dragMessages((id, over) => ({
        name: now.current.find((file) => file.id === id)?.name ?? '', place: now.current.findIndex((file) => file.id === over) + 1, total: now.current.length,
    })), []);

    const list = useRef<HTMLUListElement>(null);
    const move = (from: number, to: number) => {
        actions.move(from, to);
        announce(movedTo({ name: files[from].name, place: to + 1, total: files.length }));
    };
    const remove = (index: number) => {
        actions.remove(files[index].id);
        announce(`${files[index].name} removed.`);
        focusCard(list.current, index);
    };
    const sortable = canSort && files.length > 1;
    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} accessibility={accessibility} onDragEnd={onDragEnd}>
            <SortableContext items={files.map(({ id }) => id)} strategy={rectSortingStrategy}>
                <ul ref={list} className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] sm:gap-4">
                    {files.map((file, index) => (
                        <FileCard
                            key={file.id} file={file} index={index} total={files.length} actions={actions} sortable={sortable} canRotate={canRotate} keepsLocked={keepsLocked} note={noteOf?.(file) ?? null}
                            onMove={(by) => move(index, index + by)} onRemove={() => remove(index)}
                        />
                    ))}
                    {canAdd && (
                        // On phones the button above the cards does this, and the tile would push the main button down.
                        <li className="max-sm:hidden">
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
