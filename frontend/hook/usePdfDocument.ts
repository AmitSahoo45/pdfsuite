'use client';

import { useEffect, useRef, useState } from 'react';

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

/** Several PDFs at once, by file id. Files that stay in the list stay open. */
export const usePdfDocuments = (files: { id: string; blob: Blob }[]): Record<string, PdfjsDocument> => {
    const [docs, setDocs] = useState<Record<string, PdfjsDocument>>({});
    const open = useRef(new Map<string, { blob: Blob; doc: Promise<PdfjsDocument> }>());

    useEffect(() => {
        const wanted = new Map(files.map(({ id, blob }) => [id, blob]));
        for (const [id, entry] of open.current)
            if (wanted.get(id) !== entry.blob) {
                open.current.delete(id);
                entry.doc.then((doc) => doc.destroy()).catch(() => { /* never opened */ });
                setDocs((old) => Object.fromEntries(Object.entries(old).filter(([key]) => key !== id)));
            }
        for (const [id, blob] of wanted) {
            if (open.current.has(id)) continue;
            const doc = blob.arrayBuffer().then(async (data) => (await import('@/lib/pdfjs')).openPdfjs(new Uint8Array(data)));
            open.current.set(id, { blob, doc });
            doc.then((opened) => { if (open.current.get(id)?.doc === doc) setDocs((old) => ({ ...old, [id]: opened })); }).catch(() => { /* its card shows the problem */ });
        }
    }, [files]);

    useEffect(() => {
        const entries = open.current;
        return () => {
            entries.forEach(({ doc }) => { doc.then((opened) => opened.destroy()).catch(() => { /* never opened */ }); });
            entries.clear();
        };
    }, []);

    return docs;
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
