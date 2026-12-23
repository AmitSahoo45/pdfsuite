'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import { getToolGroup, toolPath } from '@/constants/tools';
import { searchTools } from '@/lib/toolSearch';

import { onOpenToolFinder } from './commandPaletteStore';

const isTypingTarget = (target: EventTarget | null): boolean =>
    target instanceof HTMLElement
    && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const CommandPalette = () => {
    const router = useRouter();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const listId = useId();
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [active, setActive] = useState(0);

    const results = useMemo(() => (isOpen ? searchTools(query) : []), [isOpen, query]);

    const open = useCallback(() => {
        const dialog = dialogRef.current;
        if (!dialog || dialog.open) return;
        setIsOpen(true);
        setQuery('');
        setActive(0);
        dialog.showModal();
        inputRef.current?.focus();
    }, []);

    const close = useCallback(() => dialogRef.current?.close(), []);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const commandK = event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey) && !event.altKey;
            const slash = event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !isTypingTarget(event.target);
            if (!commandK && !slash) return;
            // The home page has its own search box that also listens for "/".
            if (event.defaultPrevented) return;
            event.preventDefault();
            open();
        };

        window.addEventListener('keydown', onKeyDown);
        const stopListening = onOpenToolFinder(open);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            stopListening();
        };
    }, [open]);

    useEffect(() => {
        listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
    }, [active]);

    const go = (index: number) => {
        const tool = results[index];
        if (!tool) return;
        close();
        router.push(toolPath(tool.id));
    };

    const onKeyDown = (event: React.KeyboardEvent) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive((current) => (results.length ? (current + 1) % results.length : 0));
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((current) => (results.length ? (current - 1 + results.length) % results.length : 0));
        } else if (event.key === 'Enter') {
            event.preventDefault();
            go(active);
        }
    };

    return (
        <dialog
            ref={dialogRef}
            aria-label="Find a tool"
            onClose={() => setIsOpen(false)}
            onClick={(event) => {
                if (event.target === event.currentTarget) close();
            }}
            className="m-0 mx-auto mt-[12vh] w-[min(40rem,calc(100vw-1.5rem))] overflow-hidden rounded-lg bg-sheet p-0 text-ink backdrop:bg-[#001489]/45 dark:backdrop:bg-black/60"
        >
            <div className="flex items-center gap-3 px-4">
                <Search className="size-5 shrink-0 text-ink-faint" aria-hidden="true" />
                <input
                    ref={inputRef}
                    type="text"
                    role="combobox"
                    aria-expanded="true"
                    aria-controls={listId}
                    aria-activedescendant={results[active] ? `${listId}-${results[active].id}` : undefined}
                    aria-label="What do you need to do?"
                    placeholder="What do you need to do?"
                    autoComplete="off"
                    spellCheck={false}
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setActive(0);
                    }}
                    onKeyDown={onKeyDown}
                    className="h-14 w-full bg-transparent text-lg outline-none placeholder:text-ink-faint"
                />
                <button type="button" onClick={close} className="shrink-0 rounded-sm px-2 py-1 text-sm text-ink-soft hover:bg-well">
                    Esc
                </button>
            </div>

            <ul ref={listRef} id={listId} role="listbox" aria-label="Tools" className="max-h-[52vh] overflow-y-auto border-t border-rule p-2">
                {results.map((tool, index) => (
                    <li
                        key={tool.id}
                        id={`${listId}-${tool.id}`}
                        role="option"
                        aria-selected={index === active}
                        data-stock={getToolGroup(tool.id).stock}
                        data-play={index === active}
                        onMouseMove={() => setActive(index)}
                        onClick={() => go(index)}
                        className={`glyph-host flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 ${index === active ? 'bg-band' : ''}`}
                    >
                        <ToolGlyph id={tool.id} className="h-10 w-12 shrink-0" />
                        <span className="min-w-0">
                            <span className={`block font-semibold ${index === active ? 'text-band-title' : ''}`}>{tool.name}</span>
                            <span className="block truncate text-sm text-ink-soft">{tool.short}</span>
                        </span>
                    </li>
                ))}
            </ul>
            {isOpen && results.length === 0 && (
                <p role="status" className="px-5 pb-6 pt-2 text-ink-soft">
                    No tool does that yet. Try a shorter word, such as “merge” or “sign”.
                </p>
            )}
        </dialog>
    );
};

export default CommandPalette;
