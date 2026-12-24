'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { createLimit } from '@/lib/createLimit';
import type { PdfjsDocument } from '@/lib/pdfjs';
import { loadReader } from '@/lib/reader';
import { cn } from '@/lib/utils';

/** Only two pages are drawn at once: more take more memory, and are not faster. */
const inTurn = createLimit(2);

/** The second margin counts inside lists that scroll on their own. Browsers that do not know it draw a little later there. */
const around = (margin: string): IntersectionObserverInit => ({ rootMargin: margin, scrollMargin: margin } as IntersectionObserverInit);

/** Pixels across a page that is far away. */
const SMALL = 16;

/** One page of a PDF, drawn when it comes near the screen and let go when it is far away. `width` is in CSS pixels. */
const PageCanvas = ({ doc, index, width, className, withoutAnnotations = false, label, style }: { doc: PdfjsDocument | null; index: number; width: number; className?: string; withoutAnnotations?: boolean; label?: string; style?: CSSProperties }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    const [near, setNear] = useState(false);
    const [drawn, setDrawn] = useState(false);
    const full = useRef(false);

    useEffect(() => {
        const canvas = ref.current;
        if (!canvas) return;
        const coming = new IntersectionObserver((entries) => { if (entries[entries.length - 1].isIntersecting) setNear(true); }, around('400px'));
        const leaving = new IntersectionObserver((entries) => {
            if (entries[entries.length - 1].isIntersecting) return;
            setNear(false);
            if (!full.current) return;
            // A page in full size takes up to 18 MB, and a long document would fill the memory. The small one keeps its place.
            canvas.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
            canvas.height = Math.max(1, Math.round((canvas.height * SMALL) / canvas.width));
            canvas.width = SMALL;
            full.current = false;
            setDrawn(false);
        }, around('2500px'));
        coming.observe(canvas);
        leaving.observe(canvas);
        return () => { coming.disconnect(); leaving.disconnect(); };
    }, []);

    // Zooming changes the width many times; a redraw follows when it rests.
    const target = Math.max(1, Math.round(width));
    useEffect(() => {
        if (!near || !doc) return;
        let gone = false;
        const draw = async () => {
            if (gone) return;
            const { renderPdfjsPage } = await loadReader();
            const page = await doc.getPage(index + 1);
            const ratio = Math.min(2, window.devicePixelRatio || 1);
            const drawing = await renderPdfjsPage(page, { scale: (target * ratio) / page.getViewport({ scale: 1 }).width, withoutAnnotations });
            const canvas = ref.current;
            if (gone || !canvas) return;
            canvas.style.aspectRatio = '';
            canvas.width = drawing.canvas.width;
            canvas.height = drawing.canvas.height;
            canvas.getContext('2d', { willReadFrequently: true })?.drawImage(drawing.canvas, 0, 0);
            drawing.canvas.width = 0;
            full.current = true;
            setDrawn(true);
        };
        const timer = setTimeout(() => { inTurn(draw).catch(() => { /* the document was closed, or this page is damaged */ }); }, drawn ? 180 : 0);
        return () => { gone = true; clearTimeout(timer); };
        // `drawn` only sets the delay.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc, index, near, target, withoutAnnotations]);

    return <canvas ref={ref} style={style} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={cn('block bg-white', drawn ? 'drawn' : 'animate-pulse bg-rule', className)} />;
};

export default PageCanvas;
