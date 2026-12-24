import { languageName } from '@/constants/languages';
import { pdfToViewport } from '@/lib/editCoords';
import { TEXT_LINE_HEIGHT, wrapTextLines } from '@/lib/editTextWrap';
import { loadAsset } from '@/lib/engineAssets';
import { fontkit } from '@/lib/fontkit';
import { cropFigures } from '@/lib/pdfFigures';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { openPdfjs } from '@/lib/pdfjs';
import { blocksOf, readLayout, readPage, textOfRuns } from '@/lib/pdfLayout';
import { scriptFontPath, scriptsIn } from '@/lib/scriptFonts';
import { stripText } from '@/lib/stripText';
import { savePdf } from '@/lib/savePdf';
import { flattenEditedPdf, loadEditFonts } from '@/service/pdfEditService';
import { throwIfAborted } from '@/service/processing';
import type { TranslationOptions } from '@/types/ai';
import type { TextOverlay } from '@/types/editOverlay';
import type { Operation } from '@/types/operation';
import type { Box, PageContent, TextRun } from '@/types/pdfLayout';

import { segmentsOf, type Segment } from './document-text';
import { DOCX_MIME, buildWord } from './pdf-to-word';
import { baseNameOf, pageLayoutsOf, pdfOutput, readBytes } from './shared';

const RTL_TARGETS = new Set(['ar', 'he']);
const SMALLEST = 0.55;

const mainRun = (runs: TextRun[]): TextRun => runs.reduce((best, run) => (run.text.length > best.text.length ? run : best));
const boxOf = ({ runs }: Segment): Box => ({
    left: Math.min(...runs.map((run) => run.left)), right: Math.max(...runs.map((run) => run.right)),
    top: Math.min(...runs.map((run) => run.top)), bottom: Math.max(...runs.map((run) => run.bottom)),
});
/** The bullet or number in front of a list item, when this piece is its start. */
const markerOf = ({ block, runs }: Segment): string => (block?.list && runs[0] === block.runs[0] ? `${block.list.marker} ` : '');

const holds = (box: Box, x: number, y: number, slack: number): boolean => x >= box.left - slack && x <= box.right + slack && y >= box.top - slack && y <= box.bottom + slack;

/** Width of a text by the advance of each character. Good enough to choose a size; the real wrapping measures again. */
type Measure = (text: string, size: number, bold: boolean) => number;

const makeMeasure = async (texts: string[]): Promise<Measure> => {
    const { regular, bold } = await loadEditFonts();
    const scripts = scriptsIn(texts.join('')).filter((script) => script !== 'devanagari');
    const others = await Promise.all(scripts.map((script) => loadAsset(scriptFontPath(script))));
    const faces = [regular, bold].map((bytes) => ({ fonts: [bytes, ...others].map((font) => fontkit.create(font)), widths: new Map<string, number>() }));
    const widthOf = ({ fonts, widths }: typeof faces[number], character: string): number => {
        let width = widths.get(character);
        if (width === undefined) {
            const code = character.codePointAt(0)!;
            const font = fonts.find((candidate) => candidate.hasGlyphForCodePoint(code)) ?? fonts[0];
            width = font.glyphForCodePoint(code).advanceWidth / font.unitsPerEm;
            widths.set(character, width);
        }
        return width;
    };
    return (text, size, strong) => [...text].reduce((sum, character) => sum + widthOf(faces[strong ? 1 : 0], character), 0) * size;
};

/** How far a text may grow to the right and down before it meets something else. */
const roomOf = (segment: Segment, obstacles: Box[], rtl: boolean): { right: number; bottom: number } => {
    const box = boxOf(segment);
    if (segment.cell) {
        const area = segment.cell.box;
        const beside = obstacles.filter((other) => holds(area, other.left + 1, (other.top + other.bottom) / 2, 0) && other.top < box.bottom && other.bottom > box.top);
        const below = obstacles.filter((other) => holds(area, other.left + 1, (other.top + other.bottom) / 2, 0) && other.top >= box.bottom - 1);
        return {
            right: Math.max(box.right, rtl && beside.length > 0 ? box.right : Math.min(area.right - 2, ...beside.filter((other) => other.left >= box.right - 1).map((other) => other.left - 4))),
            bottom: Math.max(box.bottom, Math.min(area.bottom - 1, ...below.map((other) => other.top - 1))),
        };
    }
    const { page } = segment;
    const area = segment.block!.fillBox;
    const margin = Math.max(18, Math.min(...segmentsLeft(page), box.left));
    // Only a single line may get longer; the lines of a paragraph already show how wide it is.
    const single = segment.block!.lines.length === 1;
    let right = !single || rtl ? box.right : Math.max(box.right, area ? area.right - Math.min(12, box.left - area.left) : page.width - margin);
    for (const other of obstacles) if (other.left >= box.right - 1 && other.top < box.bottom && other.bottom > box.top) right = Math.min(right, other.left - 6);
    let bottom = Math.min(area ? area.bottom - 2 : page.height - 12, box.bottom + (segment.block!.size * (single ? 1.4 : 0.6)));
    for (const other of obstacles) if (other.top >= box.bottom - 1 && other.left < Math.max(right, box.right) && other.right > box.left) bottom = Math.min(bottom, other.top - 1);
    return { right: Math.max(box.right, right), bottom: Math.max(box.bottom, bottom) };
};
const segmentsLeft = (page: PageContent): number[] => blocksOf(page).map((block) => block.box.left);

const overlayFor = (segment: Segment, text: string, obstacles: Box[], measure: Measure, rtl: boolean): TextOverlay => {
    const { runs } = segment;
    const box = boxOf(segment);
    const main = mainRun(runs);
    const size = segment.block?.size ?? main.style.size;
    const content = `${markerOf(segment)}${text}`;
    const align = segment.block?.align ?? segment.cell!.align;
    const room = roomOf(segment, obstacles, rtl);
    const bold = runs.filter((run) => run.style.bold).length > runs.length / 2;
    const centered = align === 'center';
    const spare = centered ? Math.max(0, Math.min(room.right - box.right, box.left - 18)) : 0;
    const left = centered ? box.left - spare : align === 'right' && segment.cell ? segment.cell.box.left + 2 : box.left;
    const right = centered ? box.right + spare : align === 'right' ? box.right : room.right;
    const width = Math.max(8, right - left);
    // The first line keeps its height on the page.
    const baseline = Math.min(...runs.map((run) => run.baseline));
    let fontSize = size;
    for (; fontSize > size * SMALLEST && fontSize > 4; fontSize -= 0.25) {
        const lines = wrapTextLines(content, (value) => measure(value, fontSize, bold) * 1.01, width).length;
        if (lines === 1 || baseline + ((lines - 1) * fontSize * TEXT_LINE_HEIGHT) + (fontSize * 0.25) <= room.bottom) break;
    }
    return {
        id: String(segment.id), kind: 'text', pageIndex: segment.page.pageIndex, rotation: 0, opacity: 1, x: left, y: baseline - fontSize, width, height: Math.max(fontSize, room.bottom - baseline + fontSize),
        content, fontSize, color: main.style.color, align: centered ? 'center' : align === 'right' || rtl ? 'right' : 'left', bold,
    };
};

/** Text that is still on the pages, by page. */
const runsLeft = async (bytes: Uint8Array, wanted: boolean[]): Promise<TextRun[][]> => {
    const doc = await openPdfjs(bytes.slice());
    try {
        const pages: TextRun[][] = [];
        for (const [index, want] of wanted.entries()) pages.push(want ? (await readPage(await doc.getPage(index + 1), index)).lines.flatMap((line) => line.runs) : []);
        return pages;
    } finally {
        await doc.destroy();
    }
};

/**
 * One command in a PDF can write a whole table row. When its words went, its numbers went too:
 * this finds text that should have stayed but is gone, and writes it again in its place.
 */
const restore = (left: TextRun[][], stays: TextRun[][]): TextOverlay[] => stays.flatMap((runs, pageIndex) => runs
    .filter((run) => !left[pageIndex].some((other) => holds(other, (run.left + run.right) / 2, (run.top + run.bottom) / 2, 1)))
    .map((run, index) => {
        const { size, color, bold } = run.style;
        return { id: `stay-${pageIndex}-${index}`, kind: 'text' as const, pageIndex, rotation: 0, opacity: 1, x: run.left, y: run.baseline - size, width: (run.right - run.left) * 2, height: size * 1.25, content: run.text.trim(), fontSize: size, color, align: 'left' as const, bold };
    }));

export const run: Operation<TranslationOptions> = async ([file], { texts, target, output }, context) => {
    const source = await readBytes(file);
    const doc = await openPdfjs(source.slice());
    const suffix = languageName(target).toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '');
    try {
        const pages = await readLayout(doc, Array.from({ length: doc.numPages }, (_, index) => index), (done) => {
            throwIfAborted(context.signal);
            context.onProgress({ label: `Placing page ${done + 1} of ${doc.numPages}`, fraction: (done / doc.numPages) * 0.5 });
        });
        const segments = segmentsOf(pages).filter(({ id }) => texts[id]?.trim());

        if (output === 'word') {
            for (const segment of segments) {
                const { id, block, cell, runs } = segment;
                const holder = block ?? cell!;
                const written: TextRun = { ...runs[0], right: Math.max(...runs.map((run) => run.right)), style: mainRun(runs).style, text: `${markerOf(segment)}${texts[id]}` };
                holder.runs = holder.runs.flatMap((run) => (run === runs[0] ? [written] : runs.includes(run) ? [] : [run]));
                if (cell) cell.text = textOfRuns(cell.runs);
            }
            const bytes = await buildWord(pages, { ranges: '', layout: 'pages', images: true }, (page) => cropFigures(doc, page), baseNameOf(file.name));
            return { outputs: [{ filename: `${baseNameOf(file.name)}-${suffix}.docx`, mimeType: DOCX_MIME, bytes }] };
        }

        const measure = await makeMeasure(segments.map(({ id }) => texts[id]));
        const pdf = await loadUnprotectedPdf(source.slice());
        const pageLayouts = pageLayoutsOf(pdf);
        const overlays: TextOverlay[] = [];
        const stays: TextRun[][] = pages.map(() => []);
        const words: Box[][] = pages.map(() => []);
        for (const page of pages) {
            const own = segments.filter((segment) => segment.page === page);
            if (own.length === 0) continue;
            const areas = own.map(boxOf);
            words[page.pageIndex] = areas;
            stays[page.pageIndex] = (page.lines ?? []).flatMap((line) => line.runs).filter((run) => run.text.trim() && !areas.some((area) => holds(area, (run.left + run.right) / 2, (run.top + run.bottom) / 2, 1)));
            stripText(pdf, pdf.getPage(page.pageIndex), (pdfX, pdfY) => {
                const { x, y } = pdfToViewport(pageLayouts[page.pageIndex], pdfX, pdfY);
                const row = areas.filter((area) => y >= area.top - 1 && y <= area.bottom + 1.5);
                if (row.some((area) => x >= area.left - 1.5 && x <= area.right + 1.5)) return false;
                // A command can start with empty space and reach into a text further right.
                return stays[page.pageIndex].some((run) => holds(run, x, y, 1.5)) || !row.some((area) => area.left > x);
            });
            const obstacles: { box: Box; of?: Segment }[] = [
                ...blocksOf(page).filter((block) => block.kind === 'table').map((block) => ({ box: block.box })),
                ...stays[page.pageIndex].map((box) => ({ box })), ...own.map((segment, index) => ({ box: areas[index], of: segment })),
            ];
            for (const segment of own) overlays.push(overlayFor(segment, texts[segment.id], obstacles.filter(({ of }) => of !== segment).map(({ box }) => box), measure, RTL_TARGETS.has(target)));
        }
        const touched = pages.map((page) => segments.some((segment) => segment.page === page));
        let stripped = await savePdf(pdf, { updateFieldAppearances: false });
        let left = await runsLeft(stripped, touched);
        // Words whose command started inside a text that stays, such as a number in front of them, are still there.
        const over = left.map((runs, index) => runs.filter((run) => words[index].some((area) => holds(area, (run.left + run.right) / 2, (run.top + run.bottom) / 2, 0.5))));
        if (over.some((runs) => runs.length > 0)) {
            over.forEach((runs, index) => {
                if (runs.length > 0) stripText(pdf, pdf.getPage(index), (pdfX, pdfY) => {
                    const { x, y } = pdfToViewport(pageLayouts[index], pdfX, pdfY);
                    return !runs.some((run) => y >= run.top - 1 && y <= run.bottom + 1.5 && x <= run.right);
                });
            });
            stripped = await savePdf(pdf, { updateFieldAppearances: false });
            left = await runsLeft(stripped, touched);
        }
        overlays.push(...restore(left, stays));
        const { bytes } = await flattenEditedPdf({
            sourceBytes: stripped, overlays, images: {}, pageLayouts, originalFilename: file.name, signal: context.signal,
            onProgress: ({ completed, total }) => context.onProgress({ label: `Writing page ${completed} of ${total}`, fraction: 0.5 + ((completed / total) * 0.5) }),
        });
        if (output === 'pdf') return { outputs: [pdfOutput(file.name, suffix, bytes)] };

        // Each page of the original with its translation right after it, so they lie side by side in a two-page view.
        const both = await loadUnprotectedPdf(source.slice());
        const translated = await both.copyPages(await loadUnprotectedPdf(bytes), pages.map((_, index) => index));
        translated.forEach((page, index) => both.insertPage((index * 2) + 1, page));
        return { outputs: [pdfOutput(file.name, `original-and-${suffix}`, await savePdf(both))] };
    } finally {
        await doc.destroy();
    }
};
