import { encodeCanvas, releaseCanvas } from '@/lib/canvas';
import { openPdfjs } from '@/lib/pdfjs';
import { cropFigures } from '@/lib/pdfFigures';
import { blocksOf, dropEmptyColumns, readLayout, textOfRuns, withoutMarker } from '@/lib/pdfLayout';
import { throwIfAborted } from '@/service/processing';
import type { ParagraphBlock, TableBlock, TextRun } from '@/types/pdfLayout';
import type { Operation, OperationOutput } from '@/types/operation';

import { baseNameOf, eachFile, pagesFromRange, readBytes } from './shared';

export interface PdfToMarkdownOptions {
    ranges: string;
    /** Save pictures next to the text and link them. */
    images: boolean;
    /** Leave running headers, footers and page numbers out. */
    skipRunningText: boolean;
    pageMarks: boolean;
}

export const DEFAULT_PDF_TO_MARKDOWN_OPTIONS: PdfToMarkdownOptions = { ranges: '', images: true, skipRunningText: true, pageMarks: false };

const escape = (text: string): string => text.replace(/([\\`*_[\]<>])/g, '\\$1');

/** Bold and italic parts, grouped so that `**` never lands in the middle of a word. */
const inline = (runs: TextRun[], plain: boolean): string => {
    if (plain) return escape(textOfRuns(runs)).replace(/^([#>+-])(?=\s)/, '\\$1');
    const parts: { bold: boolean; italic: boolean; runs: TextRun[] }[] = [];
    for (const run of runs) {
        const last = parts[parts.length - 1];
        if (last && last.bold === run.style.bold && last.italic === run.style.italic) last.runs.push(run);
        else parts.push({ bold: run.style.bold, italic: run.style.italic, runs: [run] });
    }
    let text = '';
    parts.forEach((part, index) => {
        const words = escape(textOfRuns(part.runs));
        if (!words) return;
        const mark = `${part.bold ? '**' : ''}${part.italic ? '*' : ''}`;
        const joined = index > 0 ? textOfRuns([parts[index - 1].runs[parts[index - 1].runs.length - 1], part.runs[0]]) : '';
        const before = index > 0 ? parts[index - 1].runs[parts[index - 1].runs.length - 1].text.trim() : '';
        const spaced = index > 0 && joined.startsWith(`${before} `);
        const tight = !spaced && index > 0;
        text += `${spaced ? ' ' : ''}${mark && !tight ? `${mark}${words}${[...mark].reverse().join('')}` : words}`;
    });
    return text.replace(/^([#>+-])(?=\s)/, '\\$1');
};

/** Words cut by a hyphen at the end of a line become whole again. */
const mendHyphens = (text: string): string => text.replace(/(\p{Ll})[-‐] (\p{Ll})/gu, '$1$2');

const tableText = (table: TableBlock): string => {
    const cell = (text: string) => escape(text).replace(/\|/g, '\\|') || ' ';
    const grid = table.rows.map((row) => row.map((entry) => entry && { ...entry }));
    dropEmptyColumns([...table.columns], grid);
    const rows = grid.map((row) => row.map((entry) => cell(entry?.text ?? '')));
    const width = rows[0].length;
    const lines = [`| ${rows[0].join(' | ')} |`, `|${grid[1]?.map((entry) => (entry?.align === 'right' ? ' ---: ' : ' --- ')).join('|') ?? Array(width).fill(' --- ').join('|')}|`];
    return [...lines, ...rows.slice(1).map((row) => `| ${row.join(' | ')} |`)].join('\n');
};

const paragraphText = (block: ParagraphBlock): string => {
    if (block.heading) return `${'#'.repeat(block.heading)} ${mendHyphens(inline(block.runs, true)).replace(/^\\/, '')}`;
    if (block.runs.every((run) => run.style.mono) && block.lines.length > 1)
        return `\`\`\`\n${block.lines.map((line) => line.runs.map((run) => run.text).join('')).join('\n')}\n\`\`\``;
    const text = mendHyphens(inline(withoutMarker(block), false));
    if (!block.list) return text;
    const { ordered, marker, level } = block.list;
    const number = /^\(?(\d+)/.exec(marker)?.[1];
    return `${'    '.repeat(level)}${ordered ? (number ? `${number}.` : `- ${marker}`) : '-'} ${text}`;
};

export const run: Operation<PdfToMarkdownOptions> = (files, options, context) =>
    eachFile(files, context, 'Reading', async (file, _index, report) => {
        const doc = await openPdfjs(await readBytes(file));
        const base = baseNameOf(file.name);
        try {
            const chosen = pagesFromRange(options.ranges, doc.numPages);
            const pages = await readLayout(doc, chosen, (done) => {
                throwIfAborted(context.signal);
                report((done / chosen.length) * 0.8, `Reading page ${done + 1} of ${chosen.length}`);
            });
            if (pages.every((page) => page.characters === 0)) throw new Error(`${file.name} is a scan without text. Run OCR on it first, then convert it.`);

            const outputs: OperationOutput[] = [];
            const chunks: string[] = [];
            for (const page of pages) {
                if (options.pageMarks) chunks.push(`<!-- Page ${page.pageIndex + 1} -->`);
                const figures = options.images ? await cropFigures(doc, page) : new Map();
                const show = [...(options.skipRunningText ? [] : page.header), ...blocksOf(page), ...(options.skipRunningText ? [] : page.footer)];
                for (const block of show) {
                    if (block.kind === 'paragraph') {
                        const text = paragraphText(block);
                        const last = chunks[chunks.length - 1];
                        // List items stay together without empty lines.
                        if (block.list && last && /^\s*(-|\d+\.) /.test(last.split('\n').pop()!)) chunks[chunks.length - 1] = `${last}\n${text}`;
                        else if (text) chunks.push(text);
                    } else if (block.kind === 'table') {
                        chunks.push(tableText(block));
                    } else if (figures.has(block)) {
                        const filename = `${base}-image-${outputs.length + 1}.png`;
                        const canvas = figures.get(block);
                        outputs.push({ filename, mimeType: 'image/png', bytes: await encodeCanvas(canvas, 'image/png') });
                        releaseCanvas(canvas);
                        chunks.push(`![Image from page ${page.pageIndex + 1}](${encodeURI(filename)})`);
                    }
                }
            }
            return [{ filename: `${base}.md`, mimeType: 'text/markdown', bytes: new TextEncoder().encode(`${chunks.join('\n\n')}\n`) }, ...outputs];
        } finally {
            await doc.destroy();
        }
    });
