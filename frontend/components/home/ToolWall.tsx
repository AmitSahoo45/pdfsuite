'use client';

import { Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import { TOOLS, getToolGroup, getToolGroupById, toolPath } from '@/constants/tools';
import { searchTools } from '@/lib/toolSearch';
import { cn } from '@/lib/utils';
import type { ToolGroupId, ToolId } from '@/types/tool';

/** Strips of the wall. Groups that share a strip stand side by side on wide screens. */
const STRIPS: ToolGroupId[][] = [['arrange'], ['fix', 'protect'], ['turn'], ['make'], ['edit', 'read']];

const WIDTHS: Partial<Record<ToolGroupId, string>> = { edit: 'lg:grow-4', read: 'lg:grow-3', fix: 'lg:grow-3', protect: 'lg:grow-3' };
const COLUMNS: Record<number, string> = { 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4', 6: 'sm:grid-cols-3 lg:grid-cols-6' };

const Tile = ({ id, headline }: { id: ToolId; headline: 'h2' | 'h3' }) => {
    const Name = headline;
    return (
        <Link href={toolPath(id)} className="glyph-host group flex h-full flex-col gap-3 rounded-md p-3 text-on-band transition-colors hover:bg-sheet hover:text-ink sm:p-4">
            <ToolGlyph id={id} className="h-16 w-22 sm:h-20 sm:w-27" />
            <span>
                <Name className="type-title text-[1.15rem] sm:text-xl">{TOOLS[id].name}</Name>
                <span className="mt-1 hidden text-[0.97rem] leading-snug text-on-band-soft group-hover:text-ink-soft sm:block">{TOOLS[id].short}</span>
            </span>
        </Link>
    );
};

const Group = ({ id }: { id: ToolGroupId }) => {
    const group = getToolGroupById(id);
    return (
        <section aria-labelledby={`group-${id}`} data-stock={group.stock} className={cn('min-w-0 basis-0 bg-band px-1 pb-7 pt-7 sm:px-2 lg:px-6', WIDTHS[id] ?? 'grow')}>
            <h2 id={`group-${id}`} className="type-title px-3 text-2xl text-band-title sm:px-4">{group.name}</h2>
            <ul className={cn('mt-3 grid grid-cols-2 gap-1', COLUMNS[group.tools.length])}>
                {group.tools.map((tool) => <li key={tool}><Tile id={tool} headline="h3" /></li>)}
            </ul>
        </section>
    );
};

/** Every tool on the paper of its group, with a search box that narrows the wall down. */
const ToolWall = () => {
    const router = useRouter();
    const [query, setQuery] = useState('');
    const input = useRef<HTMLInputElement>(null);
    const searching = query.trim() !== '';
    const results = useMemo(() => (searching ? searchTools(query) : []), [query, searching]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const typing = event.target instanceof HTMLElement && (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName));
            if (event.key !== '/' || typing || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
            event.preventDefault();
            input.current?.focus();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, []);

    return (
        <div>
            <form
                role="search" className="mx-auto max-w-[92rem] px-4 pb-6 sm:px-6 lg:px-10"
                onSubmit={(event) => { event.preventDefault(); if (results[0]) router.push(toolPath(results[0].id)); }}
            >
                <label className="flex items-center gap-3 rounded-md bg-sheet px-4 focus-within:outline-3 focus-within:outline-ink">
                    <Search className="size-6 shrink-0 text-ink-faint" aria-hidden="true" />
                    <span className="sr-only">What do you need to do?</span>
                    <input
                        ref={input} type="search" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" spellCheck={false} enterKeyHint="go"
                        onKeyDown={(event) => { if (event.key === 'Escape') setQuery(''); }}
                        placeholder="What do you need to do?"
                        className="h-15 w-full min-w-0 bg-transparent text-lg outline-none placeholder:text-ink-faint sm:text-xl"
                    />
                    <kbd className="hidden shrink-0 rounded-sm bg-well px-2 py-0.5 font-sans text-ink-soft sm:block" aria-hidden="true">/</kbd>
                </label>
                <p className="sr-only" role="status">{searching ? `${results.length} tools found` : ''}</p>
            </form>

            {searching ? (
                <div className="mx-auto min-h-[60vh] max-w-[92rem] px-4 pb-16 sm:px-6 lg:px-10">
                    {results.length === 0 && <p className="text-lg">No tool does that yet. Try a shorter word, such as “merge” or “sign”.</p>}
                    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                        {results.map(({ id }, index) => (
                            <li key={id} data-stock={getToolGroup(id).stock} className={cn('bg-band', index === 0 && 'outline-3 outline-ink')}><Tile id={id} headline="h2" /></li>
                        ))}
                    </ul>
                </div>
            ) : STRIPS.map((strip) => (
                <div key={strip.join()} className="flex flex-col lg:flex-row">{strip.map((id) => <Group key={id} id={id} />)}</div>
            ))}
        </div>
    );
};

export default ToolWall;
