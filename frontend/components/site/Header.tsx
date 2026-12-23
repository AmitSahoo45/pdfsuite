'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu, Search, X } from 'lucide-react';

import { openToolFinder } from './commandPaletteStore';
import Logo from './Logo';
import ThemeToggle from './ThemeToggle';
import ToolsMenu from './ToolsMenu';

const QUICK_LINKS = [
    { href: '/merge-pdf', label: 'Merge' },
    { href: '/compress-pdf', label: 'Compress' },
    { href: '/edit-pdf', label: 'Edit' },
    { href: '/pdf-to-word', label: 'PDF to Word' },
    { href: '/workflows', label: 'Workflows' },
] as const;

const iconButton = 'inline-flex size-10 items-center justify-center rounded-md text-ink hover:bg-rule/60';

const Header = () => {
    const pathname = usePathname();
    const [menuOpen, setMenuOpen] = useState(false);
    const headerRef = useRef<HTMLElement>(null);
    const menuButtonRef = useRef<HTMLButtonElement>(null);

    useEffect(() => setMenuOpen(false), [pathname]);

    useEffect(() => {
        if (!menuOpen) return;

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            setMenuOpen(false);
            menuButtonRef.current?.focus();
        };
        const onPointerDown = (event: PointerEvent) => {
            if (!headerRef.current?.contains(event.target as Node)) setMenuOpen(false);
        };

        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('pointerdown', onPointerDown);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('pointerdown', onPointerDown);
        };
    }, [menuOpen]);

    return (
        <header ref={headerRef} className="sticky top-0 z-40 bg-desk">
            <a
                href="#main"
                className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-action focus:px-4 focus:py-2 focus:text-on-action"
            >
                Skip to content
            </a>
            <nav aria-label="Main" className="mx-auto flex h-16 max-w-[92rem] items-center gap-2 px-4 sm:px-6 lg:px-10">
                <Link href="/" className="mr-3 flex items-center gap-2.5 rounded-md" aria-label="PDFSuite home">
                    <Logo className="size-8" />
                    <span className="type-title text-[1.35rem]">PDFSuite</span>
                </Link>

                <button
                    ref={menuButtonRef}
                    type="button"
                    aria-expanded={menuOpen}
                    aria-controls="tools-menu"
                    onClick={() => setMenuOpen((open) => !open)}
                    className="hidden h-10 items-center gap-1.5 rounded-md px-3 font-semibold hover:bg-rule/60 md:inline-flex"
                >
                    All tools
                    <ChevronDown className={`size-4 transition-transform ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>

                <ul className="hidden items-center lg:flex">
                    {QUICK_LINKS.map(({ href, label }) => (
                        <li key={href}>
                            <Link
                                href={href}
                                aria-current={pathname === href ? 'page' : undefined}
                                className="inline-flex h-10 items-center rounded-md px-3 hover:bg-rule/60 aria-[current=page]:font-semibold aria-[current=page]:underline aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-4"
                            >
                                {label}
                            </Link>
                        </li>
                    ))}
                </ul>

                <div className="ml-auto flex items-center gap-1">
                    <button
                        type="button"
                        onClick={openToolFinder}
                        className="hidden h-10 items-center gap-2 rounded-md bg-sheet px-3 text-ink-soft hover:text-ink sm:inline-flex"
                    >
                        <Search className="size-4" aria-hidden="true" />
                        Find a tool
                        <kbd className="ml-4 font-sans text-sm text-ink-faint">Ctrl K</kbd>
                    </button>
                    <button type="button" onClick={openToolFinder} className={`${iconButton} sm:hidden`}>
                        <Search className="size-5" aria-hidden="true" />
                        <span className="sr-only">Find a tool</span>
                    </button>
                    <ThemeToggle className={iconButton} />
                    <button
                        type="button"
                        aria-expanded={menuOpen}
                        aria-controls="tools-menu"
                        onClick={() => setMenuOpen((open) => !open)}
                        className={`${iconButton} md:hidden`}
                    >
                        {menuOpen ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
                        <span className="sr-only">{menuOpen ? 'Close menu' : 'Open menu'}</span>
                    </button>
                </div>
            </nav>

            <div
                id="tools-menu"
                hidden={!menuOpen}
                className="absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain bg-sheet"
            >
                <div className="mx-auto max-w-[92rem] px-4 py-7 sm:px-6 lg:px-10">
                    {/* The footer links to every tool as well, so a closed menu costs nothing. */}
                    {menuOpen && <ToolsMenu onNavigate={() => setMenuOpen(false)} />}
                    <Link
                        href="/workflows"
                        onClick={() => setMenuOpen(false)}
                        className="mt-7 inline-block font-semibold underline decoration-2 underline-offset-4"
                    >
                        Workflows: run several tools in one go
                    </Link>
                </div>
            </div>
        </header>
    );
};

export default Header;
