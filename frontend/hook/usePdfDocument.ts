'use client';

import { useEffect, useState } from 'react';

import type { PdfjsDocument } from '@/lib/pdfjs';

export interface PageSize {
    width: number;
    height: number;
}

/** Opens a PDF for showing its pages, and closes it when the file changes or the view goes away. */
export const usePdfDocument = (file: Blob | null): { doc: PdfjsDocument | null; failed: boolean } => {
    const [state, setState] = useState<{ doc: PdfjsDocument | null; failed: boolean }>({ doc: null, failed: false });

    useEffect(() => {
        let gone = false;
        let opened: PdfjsDocument | null = null;
        setState({ doc: null, failed: false });
        if (!file) return;
        (async () => {
            try {
                const { openPdfjs } = await import('@/lib/pdfjs');
                opened = await openPdfjs(new Uint8Array(await file.arrayBuffer()));
                if (gone) void opened.destroy();
                else setState({ doc: opened, failed: false });
            } catch {
                if (!gone) setState({ doc: null, failed: true });
            }
        })();
        return () => {
            gone = true;
            void opened?.destroy();
        };
    }, [file]);

    return state;
};

/** Size of every page as it is shown, in points. */
export const usePageSizes = (doc: PdfjsDocument | null): PageSize[] => {
    const [sizes, setSizes] = useState<PageSize[]>([]);
    useEffect(() => {
        let gone = false;
        setSizes([]);
        if (!doc) return;
        (async () => {
            const found: PageSize[] = [];
            for (let index = 1; index <= doc.numPages; index += 1) {
                const { width, height } = (await doc.getPage(index)).getViewport({ scale: 1 });
                if (gone) return;
                found.push({ width, height });
            }
            setSizes(found);
        })().catch(() => { /* the document was closed */ });
        return () => { gone = true; };
    }, [doc]);
    return sizes;
};
