'use client';

import { useEffect, useRef, useState } from 'react';

import type { PdfjsDocument } from '@/lib/pdfjs';
import { loadReader } from '@/lib/reader';

export interface PageSize {
    width: number;
    height: number;
}

/** Opens a PDF for showing its pages, or only for its text, and closes it when the file changes or the view goes away. */
export const usePdfDocument = (file: Blob | null, textOnly = false): { doc: PdfjsDocument | null; failed: boolean } => {
    const [state, setState] = useState<{ doc: PdfjsDocument | null; failed: boolean }>({ doc: null, failed: false });

    useEffect(() => {
        let gone = false;
        let opened: PdfjsDocument | null = null;
        setState({ doc: null, failed: false });
        if (!file) return;
        (async () => {
            try {
                const { openPdfjs } = await loadReader();
                opened = await openPdfjs(file, undefined, textOnly);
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
    }, [file, textOnly]);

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
            const doc = loadReader().then(({ openPdfjs }) => openPdfjs(blob));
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

/** Pages that are measured together. */
const AT_ONCE = 25;

/**
 * Size of every page as it is shown, in points. Until a page was measured, it counts as large as the first one.
 * With `own` it is in the unit that the page counts in, which a few pages set for themselves. What is drawn on a page is saved in that unit.
 */
export const usePageSizes = (doc: PdfjsDocument | null, own = false): PageSize[] => {
    const [sizes, setSizes] = useState<PageSize[]>([]);
    useEffect(() => {
        let gone = false;
        setSizes([]);
        if (!doc) return;
        (async () => {
            const measure = async (index: number): Promise<PageSize> => {
                const page = await doc.getPage(index + 1);
                const { width, height } = page.getViewport({ scale: own ? 1 / page.userUnit : 1 });
                return { width, height };
            };
            const first = await measure(0);
            const found = Array.from({ length: doc.numPages }, () => first);
            for (let from = 0; from < found.length && !gone; from += AT_ONCE) {
                if (from === 0) setSizes([...found]);
                const some = await Promise.all(found.slice(from, from + AT_ONCE).map((_, at) => measure(from + at)));
                if (gone) return;
                // Most files have one size, and then nothing has to be drawn again.
                const differs = some.some(({ width, height }) => width !== first.width || height !== first.height);
                some.forEach((size, at) => { if (size.width !== first.width || size.height !== first.height) found[from + at] = size; });
                if (differs) setSizes([...found]);
            }
        })().catch(() => { /* the document was closed */ });
        return () => { gone = true; };
    }, [doc, own]);
    return sizes;
};
