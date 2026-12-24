'use client';

import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Copy, RotateCw, Trash2 } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Button from '@/components/ui/button';
import { TOOLS } from '@/constants/tools';
import { usePdfDocuments } from '@/hook/usePdfDocument';
import { announce } from '@/lib/announce';
import { dragMessages, movedTo, nameOfPages } from '@/lib/dragMessages';
import { focusCard } from '@/lib/focusCard';
import { focusWhenLost } from '@/lib/focusWhenLost';
import { count } from '@/lib/format';
import { moveTogether } from '@/lib/moveTogether';
import type { PdfjsDocument } from '@/lib/pdfjs';
import { cn, uuid } from '@/lib/utils';
import type { OrganizeOptions } from '@/service/operations/options';
import type { PanelProps, StageProps, ToolUi } from '@/types/workspace';

import FileGrid from '../FileGrid';
import MoveButtons from '../MoveButtons';
import PageCanvas from '../PageCanvas';
import ToolWorkspace from '../ToolWorkspace';

interface Entry {
    id: string;
    /** File id, or null for an empty page. */
    file: string | null;
    page: number;
    rotation: number;
}

interface Options {
    entries: Entry[];
    /** Files whose pages are already in the list. */
    known: string[];
    past: Entry[][];
}

interface CardProps {
    entry: Entry;
    position: number;
    last: boolean;
    doc: PdfjsDocument | undefined;
    /** Number of its file, 0 when there is only one, null for an empty page. */
    source: number | null;
    on: boolean;
    onSelect: (id: string, extend: boolean) => void;
    onMove: (id: string, by: -1 | 1) => void;
    onTurn: (id: string) => void;
    onCopy: (id: string) => void;
    onRemove: (id: string) => void;
}

const tool = 'flex size-9 items-center justify-center rounded-md hover:bg-rule pointer-coarse:size-11';

// Outside the stage, because new objects would give every card new listeners and draw them all again.
const BY_MOUSE = { activationConstraint: { distance: 6 } };
const BY_TOUCH = { activationConstraint: { delay: 180, tolerance: 6 } };
/** Enter chooses a page, so only Space picks it up. */
const BY_KEYS = { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter', 'Tab'] } };

/** A chosen page takes the other chosen pages along. */
const groupOf = (chosen: Set<string>, id: string) => (chosen.has(id) ? chosen : new Set([id]));

const PageCard = memo(function PageCard({ entry, position, last, doc, source, on, onSelect, onMove, onTurn, onCopy, onRemove }: CardProps) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: entry.id });
    const moved = source !== null && (source > 0 || entry.page + 1 !== position);
    const facts = [`Page ${position}`, !entry.file && 'empty', moved && `was page ${entry.page + 1}${source ? ` of file ${source}` : ''}`, entry.rotation > 0 && `turned ${entry.rotation} degrees`];
    return (
        <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('flex flex-col bg-sheet text-ink', on && 'outline-3 outline-offset-0 outline-action', isDragging && 'opacity-30')}>
            <div
                {...attributes} {...listeners} aria-pressed={on} aria-label={`${facts.filter(Boolean).join(', ')}. Enter chooses it, Space picks it up.`}
                onClick={(event) => onSelect(entry.id, event.shiftKey)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' && !isDragging) {
                        event.preventDefault();
                        onSelect(entry.id, event.shiftKey);
                    } else listeners?.onKeyDown?.(event);
                }}
                className="flex h-44 cursor-grab touch-manipulation items-center justify-center overflow-hidden bg-well p-2 active:cursor-grabbing sm:h-48"
            >
                {entry.file
                    ? <PageCanvas doc={doc ?? null} index={entry.page} width={150} className="max-h-full max-w-full transition-transform" style={{ transform: `rotate(${entry.rotation}deg) scale(${entry.rotation % 180 ? 0.72 : 1})` }} />
                    : <span className="flex h-full items-center justify-center bg-white px-6 text-[0.95rem] text-[#5a66b0]" style={{ aspectRatio: '210 / 297' }}>Empty</span>}
            </div>
            <div className="flex flex-wrap items-center px-1.5 pt-1">
                <span className="mr-auto pl-1 font-semibold tabular-nums">{position}</span>
                <MoveButtons name={`page ${position}`} first={position === 1} last={last} onMove={(by) => onMove(entry.id, by)} />
                {moved && <span className="w-full pl-1 text-[0.95rem] text-ink-soft tabular-nums" title="Page in the original file">was page {entry.page + 1}{source ? ` (${source})` : ''}</span>}
            </div>
            <div className="mt-auto flex justify-between px-1.5 pb-1.5">
                <button type="button" className={tool} onClick={() => onTurn(entry.id)} aria-label={`Turn page ${position}`} title="Turn"><RotateCw className="size-4.5" aria-hidden="true" /></button>
                <button type="button" className={tool} onClick={() => onCopy(entry.id)} aria-label={`Copy page ${position}`} title="Copy"><Copy className="size-4.5" aria-hidden="true" /></button>
                <button type="button" data-remove className={cn(tool, 'hover:bg-danger-soft hover:text-danger')} onClick={() => onRemove(entry.id)} aria-label={`Delete page ${position}`} title="Delete"><Trash2 className="size-4.5" aria-hidden="true" /></button>
            </div>
        </li>
    );
});

const Stage = ({ files, options, onChange, actions }: StageProps<Options>) => {
    const { entries, known, past } = options;
    const docs = usePdfDocuments(files);
    const [chosen, setChosen] = useState<Set<string>>(new Set());
    const [last, setLast] = useState<string | null>(null);
    const [dragged, setDragged] = useState<Entry | null>(null);
    const ready = files.every((file) => file.status === 'ready');

    // Files that were added bring their pages; pages of files that were removed go.
    useEffect(() => {
        const opened = files.filter((file) => file.status === 'ready' && file.pages);
        const fresh = opened.filter((file) => !known.includes(file.id));
        const gone = known.filter((id) => !files.some((file) => file.id === id));
        if (fresh.length === 0 && gone.length === 0) return;
        onChange({
            known: [...known.filter((id) => !gone.includes(id)), ...fresh.map((file) => file.id)],
            entries: [
                ...entries.filter((entry) => entry.file === null || !gone.includes(entry.file)),
                ...fresh.flatMap((file) => Array.from({ length: file.pages! }, (_, page): Entry => ({ id: uuid(), file: file.id, page, rotation: 0 }))),
            ],
            past: [],
        });
    }, [entries, files, known, onChange]);

    const sensors = useSensors(useSensor(MouseSensor, BY_MOUSE), useSensor(TouchSensor, BY_TOUCH), useSensor(KeyboardSensor, BY_KEYS));
    // The same list as long as the order stays, or turning one page would draw every card again.
    const order = entries.map(({ id }) => id).join(' ');
    const ids = useMemo(() => (order ? order.split(' ') : []), [order]);

    // The cards keep these functions, so that a click draws one card again and not all of a long document.
    const now = useRef({ entries, past, chosen, last });
    now.current = { entries, past, chosen, last };
    const list = useRef<HTMLUListElement>(null);
    // Stays when the other buttons change with the choice, so it can take the focus of one that goes away.
    const chooseButton = useRef<HTMLButtonElement>(null);
    const commit = useCallback((next: Entry[]) => onChange({ entries: next, past: [...now.current.past.slice(-49), now.current.entries] }), [onChange]);
    const turn = useCallback((which: Set<string>) => {
        const { entries: all } = now.current;
        commit(all.map((entry) => (which.has(entry.id) ? { ...entry, rotation: (entry.rotation + 90) % 360 } : entry)));
        announce(`${nameOfPages(all, which)} turned.`);
    }, [commit]);
    const copy = useCallback((which: Set<string>) => {
        const { entries: all } = now.current;
        commit(all.flatMap((entry) => (which.has(entry.id) ? [entry, { ...entry, id: uuid() }] : [entry])));
        announce(`${nameOfPages(all, which)} copied.`);
    }, [commit]);
    const remove = useCallback((which: Set<string>) => {
        const { entries: all } = now.current;
        commit(all.filter(({ id }) => !which.has(id)));
        setChosen((before) => new Set([...before].filter((id) => !which.has(id))));
        announce(`${nameOfPages(all, which)} deleted.`);
    }, [commit]);
    const turnOne = useCallback((id: string) => turn(new Set([id])), [turn]);
    const copyOne = useCallback((id: string) => copy(new Set([id])), [copy]);
    const removeOne = useCallback((id: string) => {
        const at = now.current.entries.findIndex((entry) => entry.id === id);
        remove(new Set([id]));
        focusCard(list.current, at, chooseButton.current);
    }, [remove]);
    const moveOne = useCallback((id: string, by: -1 | 1) => {
        const { entries: all } = now.current;
        const from = all.findIndex((entry) => entry.id === id);
        commit(arrayMove(all, from, from + by));
        announce(movedTo({ name: `Page ${from + 1}`, place: from + by + 1, total: all.length }));
    }, [commit]);
    const onSelect = useCallback((id: string, extend: boolean) => {
        const { entries: all, chosen: before, last: from } = now.current;
        const next = new Set(before);
        // The page that was clicked last may be deleted by now.
        const start = extend ? all.findIndex((entry) => entry.id === from) : -1;
        if (start >= 0) {
            const end = all.findIndex((entry) => entry.id === id);
            for (let index = Math.min(start, end); index <= Math.max(start, end); index += 1) next.add(all[index].id);
        } else if (next.has(id)) next.delete(id);
        else next.add(id);
        setLast(id);
        setChosen(next);
    }, []);

    const accessibility = useMemo(() => dragMessages((id, over) => {
        const { entries: all, chosen: marked } = now.current;
        const group = groupOf(marked, id);
        return { name: nameOfPages(all, group), place: moveTogether(all, group, id, over).findIndex((entry) => group.has(entry.id)) + 1, total: all.length };
    }), []);

    // The pages replace the file cards when the last locked file is opened or removed, and the pressed button goes with the cards.
    // A frame later, because after a run the screen around the pages chooses first.
    useEffect(() => {
        if (!ready) return;
        const frame = requestAnimationFrame(() => focusWhenLost(chooseButton.current));
        return () => cancelAnimationFrame(frame);
    }, [ready]);

    if (!ready) return <FileGrid files={files} actions={actions} canAdd />;

    const onDragEnd = ({ active, over }: DragEndEvent) => {
        setDragged(null);
        if (!over || active.id === over.id) return;
        const id = String(active.id);
        const next = moveTogether(entries, groupOf(chosen, id), id, String(over.id));
        if (next !== entries) commit(next);
    };
    const active = [...chosen].filter((id) => ids.includes(id));
    const quiet = 'text-on-band max-sm:px-2';
    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center text-on-band max-sm:-mx-2 sm:gap-1">
                <p className="mr-auto font-semibold max-sm:basis-full max-sm:px-2" aria-live="polite">{active.length > 0 ? `${active.length} chosen` : count(entries.length, 'page')}</p>
                {active.length > 0 && (
                    <>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => turn(chosen)}>Turn</Button>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => copy(chosen)}>Copy</Button>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => { remove(chosen); chooseButton.current?.focus(); }}>Delete</Button>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => { commit(entries.filter(({ id }) => chosen.has(id))); setChosen(new Set()); chooseButton.current?.focus(); }}>Keep only these</Button>
                    </>
                )}
                <Button ref={chooseButton} look="quiet" size="sm" className={quiet} onClick={() => setChosen(new Set(active.length > 0 ? [] : ids))}>{active.length > 0 ? 'Choose none' : 'Choose all'}</Button>
                {active.length === 0 && <Button look="quiet" size="sm" className={quiet} onClick={() => commit([...entries].reverse())}>Reverse</Button>}
                <Button
                    look="quiet" size="sm" className={quiet}
                    onClick={() => { const at = last && ids.includes(last) ? ids.indexOf(last) + 1 : entries.length; commit([...entries.slice(0, at), { id: uuid(), file: null, page: 0, rotation: 0 }, ...entries.slice(at)]); }}
                >
                    Add empty page
                </Button>
                <Button
                    look="quiet" size="sm" className={quiet} disabled={past.length === 0}
                    onClick={() => { onChange({ entries: past[past.length - 1], past: past.slice(0, -1) }); if (past.length === 1) chooseButton.current?.focus(); }}
                >
                    Undo
                </Button>
            </div>
            <DndContext sensors={sensors} collisionDetection={closestCenter} accessibility={accessibility} onDragStart={({ active: { id } }) => setDragged(entries.find((entry) => entry.id === id) ?? null)} onDragCancel={() => setDragged(null)} onDragEnd={onDragEnd}>
                <SortableContext items={ids} strategy={rectSortingStrategy}>
                    <ul ref={list} className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:gap-4">
                        {entries.map((entry, index) => (
                            <PageCard
                                key={entry.id} entry={entry} position={index + 1} last={index === entries.length - 1} doc={entry.file ? docs[entry.file] : undefined} on={chosen.has(entry.id)}
                                source={entry.file ? (files.length > 1 ? files.findIndex(({ id }) => id === entry.file) + 1 : 0) : null}
                                onSelect={onSelect} onMove={moveOne} onTurn={turnOne} onCopy={copyOne} onRemove={removeOne}
                            />
                        ))}
                    </ul>
                </SortableContext>
                <DragOverlay>
                    {dragged && (
                        <div className="relative flex h-44 rotate-2 cursor-grabbing items-center justify-center bg-sheet p-2 sm:h-48">
                            {dragged.file ? <PageCanvas doc={docs[dragged.file] ?? null} index={dragged.page} width={150} className="max-h-full max-w-full" style={{ transform: `rotate(${dragged.rotation}deg)` }} /> : <span className="text-ink">Empty</span>}
                            {chosen.has(dragged.id) && active.length > 1 && <span className="absolute right-1.5 top-1.5 rounded-md bg-action px-2 py-1 font-semibold text-on-action">{active.length}</span>}
                        </div>
                    )}
                </DragOverlay>
            </DndContext>
        </div>
    );
};

const Panel = ({ options, files }: PanelProps<Options>) => (
    <>
        <p>Drag pages into order. Click pages to choose several, then turn, copy, delete or move them together.</p>
        {files.length > 1 && (
            <div>
                <h2 className="font-semibold">Files</h2>
                <ol className="mt-1 list-decimal space-y-0.5 pl-5">{files.map((file) => <li key={file.id} className="break-words">{file.name}</li>)}</ol>
            </div>
        )}
        <p>The new file will have {count(options.entries.length, 'page')}.</p>
    </>
);

const ui: ToolUi<Options> = {
    defaults: { entries: [], known: [], past: [] },
    action: 'Save PDF',
    problem: (_files, { entries }) => (entries.some(({ file }) => file !== null) ? null : 'Keep at least one page.'),
    prepare: ({ entries }, files): OrganizeOptions => ({ pages: entries.map(({ file, page, rotation }) => ({ file: file === null ? null : files.findIndex(({ id }) => id === file), page, rotation })) }),
    Stage, Panel,
};

const Organize = () => <ToolWorkspace tool={TOOLS.organize} ui={ui} />;

export default Organize;
