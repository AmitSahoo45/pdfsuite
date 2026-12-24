'use client';

import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import Button from '@/components/ui/button';
import type { PageSize } from '@/hook/usePdfDocument';
import type { PdfjsDocument } from '@/lib/pdfjs';

import PageCanvas from './PageCanvas';

/** Width of an element, kept up to date. The element may appear later. */
export const useWidth = <Node extends HTMLElement>() => {
    const [node, ref] = useState<Node | null>(null);
    const [width, setWidth] = useState(0);
    useEffect(() => {
        if (!node) return;
        const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
        observer.observe(node);
        return () => observer.disconnect();
    }, [node]);
    return { ref, node, width };
};

export const PageSwitch = ({ page, total, onPage, children }: { page: number; total: number; onPage: (page: number) => void; children?: ReactNode }) => (
    <div className="mb-3 flex flex-wrap items-center gap-x-0.5 gap-y-1.5 text-on-band sm:gap-x-1.5">
        <Button look="quiet" size="sm" className="px-2 text-on-band" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronLeft className="size-5" aria-hidden="true" /></Button>
        <label className="flex items-center gap-1.5">
            <span>Page</span>
            <input
                type="number" min={1} max={total} value={page + 1} aria-label="Page number"
                onChange={(event) => { const next = Number(event.target.value) - 1; if (next >= 0 && next < total) onPage(next); }}
                className="h-9 w-11 rounded-md bg-sheet px-1 text-center text-ink sm:w-16 sm:px-2"
            />
            <span>of {total}</span>
        </label>
        <Button look="quiet" size="sm" className="px-2 text-on-band" aria-label="Next page" disabled={page >= total - 1} onClick={() => onPage(page + 1)}><ChevronRight className="size-5" aria-hidden="true" /></Button>
        <div className="ml-auto flex flex-wrap items-center gap-1">{children}</div>
    </div>
);

/** Smaller, fit and larger. `zoom` is what shows now, 1 for the real size; `null` goes back to the width of the window. */
export const ZoomButtons = ({ zoom, onZoom }: { zoom: number; onZoom: (zoom: number | null) => void }) => (
    <span className="flex shrink-0 items-center">
        <Button look="quiet" size="sm" className="px-2 text-on-band" aria-label="Smaller" title="Smaller" onClick={() => onZoom(Math.max(0.25, zoom / 1.2))}><ZoomOut className="size-5" aria-hidden="true" /></Button>
        <Button look="quiet" size="sm" className="min-w-12 px-1 text-on-band tabular-nums sm:min-w-16" title="Back to the start size" onClick={() => onZoom(null)}>{Math.round(zoom * 100)}%</Button>
        <Button look="quiet" size="sm" className="px-2 text-on-band" aria-label="Larger" title="Larger" onClick={() => onZoom(Math.min(4, zoom * 1.2))}><ZoomIn className="size-5" aria-hidden="true" /></Button>
    </span>
);

/** One large page to draw on. The children lie over the page and use fractions of it. */
export const LargePage = ({ doc, page, size, children, maxWidth = 820 }: { doc: PdfjsDocument | null; page: number; size: PageSize | undefined; children?: ReactNode; maxWidth?: number }) => {
    const { ref, width: room } = useWidth<HTMLDivElement>();
    // A page should fit on the screen without scrolling where that is possible.
    const tall = typeof window === 'undefined' ? 700 : Math.max(480, window.innerHeight - 210);
    const width = Math.min(room, maxWidth, size ? Math.max(320, (tall * size.width) / size.height) : room);
    return (
        <div ref={ref} className="flex justify-center">
            <div className="relative shrink-0 bg-white" style={{ width: width || '100%', aspectRatio: size ? `${size.width} / ${size.height}` : '210 / 297' }}>
                {width > 0 && <PageCanvas key={page} doc={doc} index={page} width={width} className="size-full" label={`Page ${page + 1}`} />}
                {children}
            </div>
        </div>
    );
};
