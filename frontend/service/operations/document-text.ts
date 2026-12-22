import { openPdfjs } from '@/lib/pdfjs';
import { blocksOf, readLayout, textOfRuns, withoutMarker } from '@/lib/pdfLayout';
import { throwIfAborted } from '@/service/processing';
import type { DocumentText } from '@/types/ai';
import type { Operation } from '@/types/operation';
import type { Box, PageContent, ParagraphBlock, TableCell, TextRun } from '@/types/pdfLayout';

import { readBytes } from './shared';

export interface Segment {
    id: number;
    page: PageContent;
    text: string;
    runs: TextRun[];
    block: ParagraphBlock | null;
    cell: TableCell | null;
}

/** Text on top of pictures, such as in a brochure, as paragraphs of its own. */
const textInFigure = (page: PageContent, box: Box): ParagraphBlock[] => {
    const inside = (page.lines ?? []).filter((line) => (line.left + line.right) / 2 >= box.left && (line.left + line.right) / 2 <= box.right && (line.top + line.bottom) / 2 >= box.top && (line.top + line.bottom) / 2 <= box.bottom);
    const blocks: ParagraphBlock[] = [];
    for (const line of inside) {
        const above = blocks.find((block) => {
            const last = block.lines[block.lines.length - 1];
            const step = line.baseline - last.baseline;
            return step > 0 && step < line.size * 1.9 && Math.abs(last.size - line.size) < 0.6 && last.runs[0].style.color === line.runs[0].style.color && Math.abs(line.left - block.lines[0].left) < 3;
        });
        if (above) {
            above.lines.push(line);
            above.runs.push(...line.runs);
            above.box = { left: Math.min(above.box.left, line.left), top: above.box.top, right: Math.max(above.box.right, line.right), bottom: line.bottom };
        } else {
            blocks.push({ kind: 'paragraph', box: { left: line.left, top: line.top, right: line.right, bottom: line.bottom }, runs: [...line.runs], lines: [line], align: 'left', heading: 0, list: null, size: line.size });
        }
    }
    return blocks;
};

/** Words far apart on one line, such as the titles of columns, are separate texts. */
const splitAtGaps = (runs: TextRun[]): TextRun[][] => {
    const parts: TextRun[][] = [];
    for (const run of runs) {
        // A wide space is a gap too.
        if (!run.text.trim() && run.right - run.left > run.style.size) continue;
        const last = parts[parts.length - 1]?.at(-1);
        const sameRow = last && Math.abs(last.baseline - run.baseline) < run.style.size * 0.5;
        if (last && (!sameRow || (run.left - last.right < run.style.size * 1.8 && last.left - run.right < run.style.size * 1.8))) parts[parts.length - 1].push(run);
        else parts.push([run]);
    }
    return parts;
};

/** Every piece of text with words in it. Reading the same file again gives the same numbers. */
export const segmentsOf = (pages: PageContent[]): Segment[] => {
    const segments: Segment[] = [];
    const add = (page: PageContent, runs: TextRun[], block: ParagraphBlock | null, cell: TableCell | null) => {
        const parts = block && block.lines.length > 1 ? [runs] : splitAtGaps(runs);
        for (const part of parts) {
            const text = textOfRuns(part === parts[0] && block?.list ? withoutMarker({ ...block, runs: part }) : part);
            if (/\p{L}{2}|[\u3040-\u30ff\u3400-\u9fff]/u.test(text)) segments.push({ id: segments.length, page, text, runs: part, block, cell });
        }
    };
    for (const page of pages) {
        for (const block of [...page.header, ...blocksOf(page), ...page.footer]) {
            if (block.kind === 'paragraph') add(page, block.runs, block, null);
            else if (block.kind === 'figure') for (const inside of textInFigure(page, block.box)) add(page, inside.runs, inside, null);
            else for (const cell of block.rows.flat()) if (cell) add(page, cell.runs, null, cell);
        }
    }
    return segments;
};

/** Reads the text of one PDF for Summarize and Translate. */
export const run: Operation<unknown> = async ([file], _options, context) => {
    const doc = await openPdfjs(await readBytes(file));
    try {
        const pages = await readLayout(doc, Array.from({ length: doc.numPages }, (_, index) => index), (done) => {
            throwIfAborted(context.signal);
            context.onProgress({ label: `Reading page ${done + 1} of ${doc.numPages}`, fraction: done / doc.numPages });
        });
        const segments = segmentsOf(pages).map(({ id, page, text }) => ({ id, page: page.pageIndex, text }));
        const details: DocumentText = { segments, pageCount: doc.numPages, characters: segments.reduce((sum, { text }) => sum + text.length, 0) };
        return { outputs: [], details };
    } finally {
        await doc.destroy();
    }
};
