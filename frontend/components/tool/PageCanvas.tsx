'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { createLimit } from '@/lib/createLimit';
import type { PdfjsDocument } from '@/lib/pdfjs';
import { cn } from '@/lib/utils';

/** Only a few pages are drawn at once, or long documents would freeze the page. */
const inTurn = createLimit(3);

/** One page of a PDF, drawn when it comes into view. `width` is in CSS pixels. */
const PageCanvas = ({ doc, index, width, className, withoutAnnotations = false, label, style }: { doc: PdfjsDocument | null; index: number; width: number; className?: string; withoutAnnotations?: boolean; label?: string; style?: CSSProperties }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    const [near, setNear] = useState(false);
    const [drawn, setDrawn] = useState(false);

    useEffect(() => {
        const canvas = ref.current;
        if (!canvas) return;
        const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setNear(true); observer.disconnect(); } }, { rootMargin: '400px' });
        observer.observe(canvas);
        return () => observer.disconnect();
    }, []);

    // Zooming changes the width many times; a redraw follows when it rests.
    const target = Math.max(1, Math.round(width));
    useEffect(() => {
        if (!near || !doc) return;
        let gone = false;
        const draw = async () => {
            if (gone) return;
            const { renderPdfjsPage } = await import('@/lib/pdfjs');
            const page = await doc.getPage(index + 1);
            const ratio = Math.min(2, window.devicePixelRatio || 1);
            const drawing = await renderPdfjsPage(page, { scale: (target * ratio) / page.getViewport({ scale: 1 }).width, withoutAnnotations });
            const canvas = ref.current;
            if (gone || !canvas) return;
            canvas.width = drawing.canvas.width;
            canvas.height = drawing.canvas.height;
            canvas.getContext('2d')?.drawImage(drawing.canvas, 0, 0);
            drawing.canvas.width = 0;
            setDrawn(true);
        };
        const timer = setTimeout(() => { inTurn(draw).catch(() => { /* the document was closed, or this page is damaged */ }); }, drawn ? 180 : 0);
        return () => { gone = true; clearTimeout(timer); };
        // `drawn` only sets the delay.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [doc, index, near, target, withoutAnnotations]);

    return <canvas ref={ref} style={style} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={cn('block bg-white', !drawn && 'animate-pulse bg-rule', className)} />;
};

export default PageCanvas;
