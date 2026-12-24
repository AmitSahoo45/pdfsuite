'use client';

import { Check, RotateCw } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

import Button from '@/components/ui/button';
import { usePageSizes, usePdfDocument, type PageSize } from '@/hook/usePdfDocument';
import { announce } from '@/lib/announce';
import { focusWhenLost } from '@/lib/focusWhenLost';
import { count } from '@/lib/format';
import { pagesToRanges, rangesToPages } from '@/lib/pageRanges';
import { cn } from '@/lib/utils';
import type { StageProps, ToolFile } from '@/types/workspace';

import FileGrid from './FileGrid';
import PageCanvas from './PageCanvas';

interface PagePickerProps {
    file: ToolFile;
    ranges: string;
    whenEmpty: 'all' | 'none';
    onRanges: (ranges: string) => void;
    turnOf?: (page: number) => number;
    onTurn?: (page: number) => void;
    /** Drawn over a page: gets its number, its size in its own unit and its place among the chosen pages. */
    overlay?: (page: number, size: PageSize, order: number) => ReactNode;
}

// `content-visibility` cuts off what stands outside a card, also the focus ring of its page, so the card draws that ring.
const RING = 'rounded-sm has-[>[aria-pressed]:focus-visible]:outline-3 has-[>[aria-pressed]:focus-visible]:outline-offset-2 has-[>[aria-pressed]:focus-visible]:outline-(--band-title)';

/** All pages of one PDF. A click takes a page in or out; Shift takes a row of pages. */
export const PagePicker = ({ file, ranges, whenEmpty, onRanges, turnOf, onTurn, overlay }: PagePickerProps) => {
    const { doc, failed } = usePdfDocument(file.blob);
    const sizes = usePageSizes(overlay ? doc : null, true);
    const last = useRef(0);
    const allButton = useRef<HTMLButtonElement>(null);
    // The pages replace the file cards when one file is left or a password was typed, and the pressed button goes with the cards.
    // A frame later, because after a run the screen around the pages chooses first.
    useEffect(() => {
        const frame = requestAnimationFrame(() => focusWhenLost(allButton.current));
        return () => cancelAnimationFrame(frame);
    }, []);
    const total = doc?.numPages ?? file.pages ?? 0;
    const chosen = rangesToPages(ranges, total, whenEmpty) ?? new Set<number>();

    const order = new Map([...chosen].sort((a, b) => a - b).map((page, index) => [page, index]));

    const save = (pages: Set<number>) => onRanges(whenEmpty === 'all' && pages.size === total ? '' : pagesToRanges(pages));
    const toggle = (page: number, extend: boolean) => {
        const next = new Set(chosen);
        const on = !next.has(page);
        const [from, to] = extend ? [Math.min(last.current, page), Math.max(last.current, page)] : [page, page];
        for (let index = from; index <= to; index += 1) { if (on) next.add(index); else next.delete(index); }
        last.current = page;
        // An empty text would mean every page again.
        if (next.size === 0 && whenEmpty === 'all') return;
        save(next);
    };

    if (failed) return <p role="alert" className="text-on-band">The pages of this file could not be shown.</p>;
    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center gap-2 text-on-band">
                <p className="mr-auto min-w-0 font-semibold" aria-live="polite">{chosen.size} of {count(total, 'page')} chosen</p>
                <Button ref={allButton} look="quiet" size="sm" className="text-on-band" onClick={() => onRanges(whenEmpty === 'all' ? '' : pagesToRanges(Array.from({ length: total }, (_, index) => index)))}>All</Button>
                <Button look="quiet" size="sm" className="text-on-band" onClick={() => save(new Set(Array.from({ length: total }, (_, index) => index).filter((index) => index % 2 === 0)))}>Odd</Button>
                {total > 1 && <Button look="quiet" size="sm" className="text-on-band" onClick={() => save(new Set(Array.from({ length: total }, (_, index) => index).filter((index) => index % 2 === 1)))}>Even</Button>}
                {whenEmpty === 'none' && <Button look="quiet" size="sm" className="text-on-band" onClick={() => onRanges('')}>None</Button>}
            </div>
            <ul className={cn('grid gap-3 sm:gap-4', overlay ? 'grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(17rem,1fr))]' : 'grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]')}>
                {Array.from({ length: total }, (_, page) => {
                    const on = chosen.has(page);
                    const turn = turnOf?.(page) ?? 0;
                    return (
                        <li key={page} className={cn('relative [content-visibility:auto]', RING, overlay ? '[contain-intrinsic-size:auto_24rem]' : '[contain-intrinsic-size:auto_11rem] sm:[contain-intrinsic-size:auto_13rem]')}>
                            <button
                                type="button" aria-pressed={on} aria-label={`Page ${page + 1}`} onClick={(event) => toggle(page, event.shiftKey)}
                                className={cn('flex w-full items-center justify-center overflow-hidden rounded-sm bg-sheet p-2', !overlay && 'h-44 sm:h-52', !on && 'opacity-45 hover:opacity-80')}
                            >
                                {overlay ? (
                                    <PageCanvas doc={doc} index={page} width={320} className="w-full" />
                                ) : <PageCanvas doc={doc} index={page} width={150} className="max-h-full max-w-full transition-transform" style={turn ? { transform: `rotate(${turn}deg) scale(${turn % 180 ? 0.72 : 1})` } : undefined} />}
                            </button>
                            {/* Beside the button, so its text is not taken for the name of the button. */}
                            {overlay && on && sizes[page] && (
                                <svg aria-hidden="true" className="pointer-events-none absolute left-2 top-2 h-auto w-[calc(100%-1rem)]" viewBox={`0 0 ${sizes[page].width} ${sizes[page].height}`}>
                                    {overlay(page, sizes[page], order.get(page) ?? 0)}
                                </svg>
                            )}
                            <span aria-hidden="true" className={cn('pointer-events-none absolute left-1.5 top-1.5 flex h-7 min-w-7 items-center justify-center gap-0.5 rounded-sm px-1.5 text-[0.95rem] font-semibold tabular-nums', on ? 'bg-[#001489] text-white' : 'bg-rule text-ink')}>
                                {on && <Check className="size-3.5" strokeWidth={3} />}{page + 1}
                            </span>
                            {onTurn && (
                                <button type="button" onClick={() => { onTurn(page); announce(`Page ${page + 1} turned.`); }} aria-label={`Turn page ${page + 1}`} title="Turn" className="absolute bottom-1.5 right-1.5 flex size-9 items-center justify-center rounded-md bg-sheet text-ink hover:bg-rule pointer-coarse:size-11">
                                    <RotateCw className="size-4.5" aria-hidden="true" />
                                </button>
                            )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};

interface Config<Options> {
    whenEmpty?: 'all' | 'none' | ((options: Options) => 'all' | 'none');
    /** Show pages only when this holds, otherwise the file cards. */
    when?: (options: Options) => boolean;
    overlay?: (options: Options, chosen: number) => NonNullable<PagePickerProps['overlay']>;
}

/** File cards for several files; the pages themselves when there is one. */
export const pagesStage = <Options extends { ranges: string }>({ whenEmpty = 'all', when = () => true, overlay }: Config<Options> = {}) => {
    const Stage = ({ files, options, onChange, actions }: StageProps<Options>) => {
        const [file] = files;
        if (files.length !== 1 || file.status !== 'ready' || !when(options)) return <FileGrid files={files} actions={actions} canAdd={files.length > 0} />;
        const empty = typeof whenEmpty === 'function' ? whenEmpty(options) : whenEmpty;
        const chosen = overlay ? rangesToPages(options.ranges, file.pages ?? 0, empty)?.size ?? 0 : 0;
        return <PagePicker file={file} ranges={options.ranges} whenEmpty={empty} overlay={overlay?.(options, chosen)} onRanges={(ranges) => onChange({ ranges } as Partial<Options>)} />;
    };
    return Stage;
};
