'use client';

import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Copy, RotateCw, Trash2 } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Button from '@/components/ui/button';
import { TOOLS } from '@/constants/tools';
import { usePdfDocuments } from '@/hook/usePdfDocument';
import { count } from '@/lib/format';
import type { PdfjsDocument } from '@/lib/pdfjs';
import { cn, uuid } from '@/lib/utils';
import type { OrganizeOptions } from '@/service/operations/options';
import type { PanelProps, StageProps, ToolUi } from '@/types/workspace';

import FileGrid from '../FileGrid';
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
    doc: PdfjsDocument | undefined;
    source: number | null;
    on: boolean;
    onSelect: (id: string, extend: boolean) => void;
    onTurn: (id: string) => void;
    onCopy: (id: string) => void;
    onRemove: (id: string) => void;
}

const tool = 'flex size-9 items-center justify-center rounded-md hover:bg-rule';

const PageCard = memo(function PageCard({ entry, position, doc, source, on, onSelect, onTurn, onCopy, onRemove }: CardProps) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: entry.id });
    return (
        <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('flex flex-col bg-sheet text-ink outline-3 outline-offset-0', on ? 'outline-action' : 'outline-transparent', isDragging && 'opacity-30')}>
            <div
                {...attributes} {...listeners} aria-pressed={on} aria-label={`Page ${position}${entry.file ? '' : ', empty'}. Click to choose it, drag to move it.`}
                onClick={(event) => onSelect(entry.id, event.shiftKey)}
                className="flex h-44 cursor-grab touch-manipulation items-center justify-center overflow-hidden bg-well p-2 active:cursor-grabbing sm:h-48"
            >
                {entry.file
                    ? <PageCanvas doc={doc ?? null} index={entry.page} width={150} className="max-h-full max-w-full transition-transform" style={{ transform: `rotate(${entry.rotation}deg) scale(${entry.rotation % 180 ? 0.72 : 1})` }} />
                    : <span className="flex h-full items-center justify-center bg-white px-6 text-[0.95rem] text-[#5a66b0]" style={{ aspectRatio: '210 / 297' }}>Empty</span>}
            </div>
            <div className="flex items-center gap-0.5 px-1.5 py-1">
                <span className="mr-auto pl-1 font-semibold tabular-nums">{position}{source !== null && <span className="ml-1.5 text-[0.95rem] font-normal text-ink-soft" title="Page in the original file">was {entry.page + 1}{source > 0 ? ` (${source})` : ''}</span>}</span>
            </div>
            <div className="flex justify-between px-1.5 pb-1.5">
                <button type="button" className={tool} onClick={() => onTurn(entry.id)} aria-label={`Turn page ${position}`} title="Turn"><RotateCw className="size-4.5" aria-hidden="true" /></button>
                <button type="button" className={tool} onClick={() => onCopy(entry.id)} aria-label={`Copy page ${position}`} title="Copy"><Copy className="size-4.5" aria-hidden="true" /></button>
                <button type="button" className={cn(tool, 'hover:bg-danger-soft hover:text-danger')} onClick={() => onRemove(entry.id)} aria-label={`Delete page ${position}`} title="Delete"><Trash2 className="size-4.5" aria-hidden="true" /></button>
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

    const sensors = useSensors(
        useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );
    const ids = useMemo(() => entries.map(({ id }) => id), [entries]);

    // The cards keep these functions, so that a click draws one card again and not all of a long document.
    const now = useRef({ entries, past, chosen, last });
    now.current = { entries, past, chosen, last };
    const commit = useCallback((next: Entry[]) => onChange({ entries: next, past: [...now.current.past.slice(-49), now.current.entries] }), [onChange]);
    const turn = useCallback((which: Set<string>) => commit(now.current.entries.map((entry) => (which.has(entry.id) ? { ...entry, rotation: (entry.rotation + 90) % 360 } : entry))), [commit]);
    const copy = useCallback((which: Set<string>) => commit(now.current.entries.flatMap((entry) => (which.has(entry.id) ? [entry, { ...entry, id: uuid() }] : [entry]))), [commit]);
    const remove = useCallback((which: Set<string>) => { commit(now.current.entries.filter(({ id }) => !which.has(id))); setChosen(new Set()); }, [commit]);
    const turnOne = useCallback((id: string) => turn(new Set([id])), [turn]);
    const copyOne = useCallback((id: string) => copy(new Set([id])), [copy]);
    const removeOne = useCallback((id: string) => remove(new Set([id])), [remove]);
    const onSelect = useCallback((id: string, extend: boolean) => {
        const { entries: all, chosen: before, last: from } = now.current;
        const next = new Set(before);
        if (extend && from) {
            const [start, end] = [all.findIndex((entry) => entry.id === from), all.findIndex((entry) => entry.id === id)].sort((a, b) => a - b);
            for (let index = Math.max(0, start); index <= end; index += 1) next.add(all[index].id);
        } else if (next.has(id)) next.delete(id);
        else next.add(id);
        setLast(id);
        setChosen(next);
    }, []);

    if (!ready) return <FileGrid files={files} actions={actions} canAdd />;

    const onDragEnd = ({ active, over }: DragEndEvent) => {
        setDragged(null);
        if (!over || active.id === over.id) return;
        // A chosen page takes the other chosen pages along.
        const group = chosen.has(String(active.id)) ? entries.filter(({ id }) => chosen.has(id)) : entries.filter(({ id }) => id === active.id);
        if (group.some(({ id }) => id === over.id)) return;
        const forward = ids.indexOf(String(active.id)) < ids.indexOf(String(over.id));
        const rest = entries.filter((entry) => !group.includes(entry));
        rest.splice(rest.findIndex(({ id }) => id === over.id) + (forward ? 1 : 0), 0, ...group);
        commit(rest);
    };
    const active = [...chosen].filter((id) => ids.includes(id));
    const quiet = 'text-on-band';
    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center gap-1 text-on-band">
                <p className="mr-auto font-semibold" aria-live="polite">{active.length > 0 ? `${active.length} chosen` : count(entries.length, 'page')}</p>
                {active.length > 0 ? (
                    <>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => turn(chosen)}>Turn</Button>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => copy(chosen)}>Copy</Button>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => remove(chosen)}>Delete</Button>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => { commit(entries.filter(({ id }) => chosen.has(id))); setChosen(new Set()); }}>Keep only these</Button>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => setChosen(new Set())}>Choose none</Button>
                    </>
                ) : (
                    <>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => setChosen(new Set(ids))}>Choose all</Button>
                        <Button look="quiet" size="sm" className={quiet} onClick={() => commit([...entries].reverse())}>Reverse</Button>
                    </>
                )}
                <Button
                    look="quiet" size="sm" className={quiet}
                    onClick={() => { const at = last && ids.includes(last) ? ids.indexOf(last) + 1 : entries.length; commit([...entries.slice(0, at), { id: uuid(), file: null, page: 0, rotation: 0 }, ...entries.slice(at)]); }}
                >
                    Add empty page
                </Button>
                <Button look="quiet" size="sm" className={quiet} disabled={past.length === 0} onClick={() => onChange({ entries: past[past.length - 1], past: past.slice(0, -1) })}>Undo</Button>
            </div>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={({ active: { id } }) => setDragged(entries.find((entry) => entry.id === id) ?? null)} onDragCancel={() => setDragged(null)} onDragEnd={onDragEnd}>
                <SortableContext items={ids} strategy={rectSortingStrategy}>
                    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:gap-4">
                        {entries.map((entry, index) => (
                            <PageCard
                                key={entry.id} entry={entry} position={index + 1} doc={entry.file ? docs[entry.file] : undefined} on={chosen.has(entry.id)}
                                source={entry.file ? (files.length > 1 ? files.findIndex(({ id }) => id === entry.file) + 1 : 0) : null}
                                onSelect={onSelect} onTurn={turnOne} onCopy={copyOne} onRemove={removeOne}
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
