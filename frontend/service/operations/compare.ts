import { diffArrays } from 'diff';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';

import { get2d, releaseCanvas } from '@/lib/canvas';
import { viewportRectToPdfDraw } from '@/lib/editCoords';
import { count } from '@/lib/format';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { openPdfjs, renderPdfjsPage, type PdfjsDocument } from '@/lib/pdfjs';
import { wordsOnPage } from '@/lib/pictureText';
import { savePdf } from '@/lib/savePdf';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { baseNameOf, pageLayoutsOf, readBytes } from './shared';
import { type CompareOptions } from './options';

export { DEFAULT_COMPARE_OPTIONS, type CompareOptions } from './options';

/** Fractions of the displayed page, from the top left. */
export interface ChangeBox {
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface TextChange {
    id: number;
    kind: 'added' | 'removed' | 'changed';
    before: string;
    after: string;
    beforeBoxes: ChangeBox[];
    afterBoxes: ChangeBox[];
    /** Nearest page on each side, for scrolling. */
    beforePage: number;
    afterPage: number;
}

export interface CompareDetails {
    changes: TextChange[];
    /** Page pairs that look different, with the share of the page that differs. */
    visual: { page: number; share: number; boxes: ChangeBox[] }[];
    /** False when only the text was compared. */
    comparedLook: boolean;
    pages: [number, number];
    words: [number, number];
}

interface Word extends ChangeBox { text: string }

const readWords = async (doc: PdfjsDocument): Promise<Word[]> => {
    const words: Word[] = [];
    for (let index = 0; index < doc.numPages; index += 1) {
        const page = await doc.getPage(index + 1);
        const { width, height } = page.getViewport({ scale: 1 / page.userUnit });
        // Running text differs between files in how it is cut into pieces; neighbours without a gap are one word.
        let last: { word: Word; right: number; bottom: number } | null = null;
        for (const { text, left, right, top, bottom } of await wordsOnPage(page)) {
            const size = bottom - top;
            if (last && Math.abs(last.bottom - bottom) < size * 0.2 && left - last.right < size * 0.08 && left >= last.right - (size * 0.3)) {
                last.word.text += text;
                last.word.width = (right / width) - last.word.x;
                last.right = right;
                continue;
            }
            const word = { text, page: index, x: left / width, y: top / height, width: (right - left) / width, height: size / height };
            words.push(word);
            last = { word, right, bottom };
        }
        page.cleanup();
    }
    return words;
};

/** One box for each line, not one for each word. */
const joinBoxes = (words: Word[]): ChangeBox[] => {
    const boxes: ChangeBox[] = [];
    for (const { page, x, y, width, height } of words) {
        const last = boxes[boxes.length - 1];
        if (last && last.page === page && Math.abs(last.y - y) < height * 0.3 && x >= last.x) last.width = Math.max(last.width, x + width - last.x);
        else boxes.push({ page, x, y, width, height });
    }
    return boxes;
};

export const compareWords = (before: Word[], after: Word[], options: Pick<CompareOptions, 'ignoreCase' | 'ignorePunctuation'>): TextChange[] => {
    const normal = (text: string) => {
        let result = text.normalize('NFKC').replace(/[\u2018\u2019]/g, '\'').replace(/[\u201c\u201d]/g, '"').replace(/\u00ad/g, '');
        if (options.ignoreCase) result = result.toLocaleLowerCase();
        if (options.ignorePunctuation) result = result.replace(/[\p{P}\p{S}]/gu, '');
        return result;
    };
    const left = before.filter((word) => normal(word.text));
    const right = after.filter((word) => normal(word.text));
    const parts = diffArrays(left.map((word) => normal(word.text)), right.map((word) => normal(word.text)));
    const changes: TextChange[] = [];
    let a = 0;
    let b = 0;
    for (let index = 0; index < parts.length; index += 1) {
        const part = parts[index];
        if (!part.added && !part.removed) { a += part.value.length; b += part.value.length; continue; }
        const gone: Word[] = [];
        const come: Word[] = [];
        // One or two equal words between changes belong to the same sentence change.
        for (; index < parts.length; index += 1) {
            const next = parts[index];
            if (next.removed) { gone.push(...left.slice(a, a + next.value.length)); a += next.value.length; }
            else if (next.added) { come.push(...right.slice(b, b + next.value.length)); b += next.value.length; }
            else break;
        }
        index -= 1;
        changes.push({
            id: changes.length, kind: gone.length === 0 ? 'added' : come.length === 0 ? 'removed' : 'changed',
            before: gone.map((word) => word.text).join(' '), after: come.map((word) => word.text).join(' '),
            beforeBoxes: joinBoxes(gone), afterBoxes: joinBoxes(come),
            beforePage: gone[0]?.page ?? left[Math.min(a, left.length - 1)]?.page ?? 0,
            afterPage: come[0]?.page ?? right[Math.min(b, right.length - 1)]?.page ?? 0,
        });
    }
    return changes;
};

/** Share of a box that lies under other boxes, with a small margin around them. */
const coverage = (box: ChangeBox, others: ChangeBox[]): number => {
    let covered = 0;
    for (let row = 0; row < 8; row += 1)
        for (let column = 0; column < 8; column += 1) {
            const x = box.x + (((column + 0.5) / 8) * box.width);
            const y = box.y + (((row + 0.5) / 8) * box.height);
            if (others.some((other) => x > other.x - 0.02 && x < other.x + other.width + 0.02 && y > other.y - 0.012 && y < other.y + other.height + 0.012)) covered += 1;
        }
    return covered / 64;
};

const GRID = 64;

/** Compares how two pages look, in a grid, so that small shifts in smoothing do not count. */
const lookDifferent = async (first: PdfjsDocument, second: PdfjsDocument, index: number): Promise<CompareDetails['visual'][number] | null> => {
    const draw = async (doc: PdfjsDocument) => {
        const page = await doc.getPage(index + 1);
        const { width } = page.getViewport({ scale: 1 });
        const { canvas } = await renderPdfjsPage(page, { scale: 512 / width });
        const { data } = get2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
        const size = { data, width: canvas.width, height: canvas.height };
        releaseCanvas(canvas);
        return size;
    };
    const [a, b] = [await draw(first), await draw(second)];
    const rows = Math.ceil((GRID * a.height) / a.width);
    const cells: boolean[] = [];
    for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < GRID; column += 1) {
            const mean = (image: typeof a) => {
                const sums = [0, 0, 0];
                let count = 0;
                for (let y = Math.floor((row / rows) * image.height); y < Math.floor(((row + 1) / rows) * image.height); y += 1)
                    for (let x = Math.floor((column / GRID) * image.width); x < Math.floor(((column + 1) / GRID) * image.width); x += 1) {
                        for (let channel = 0; channel < 3; channel += 1) sums[channel] += image.data[(((y * image.width) + x) * 4) + channel];
                        count += 1;
                    }
                return sums.map((sum) => sum / Math.max(1, count));
            };
            const [one, two] = [mean(a), mean(b)];
            cells.push(one.some((value, channel) => Math.abs(value - two[channel]) > 18));
        }
    }
    const changed = cells.filter(Boolean).length;
    if (changed === 0) return null;
    const boxes: ChangeBox[] = [];
    const seen = new Set<number>();
    cells.forEach((different, start) => {
        if (!different || seen.has(start)) return;
        const stack = [start];
        seen.add(start);
        let [left, right, top, bottom] = [GRID, 0, rows, 0];
        while (stack.length > 0) {
            const at = stack.pop()!;
            const column = at % GRID;
            const row = Math.floor(at / GRID);
            left = Math.min(left, column); right = Math.max(right, column + 1); top = Math.min(top, row); bottom = Math.max(bottom, row + 1);
            for (let dy = -2; dy <= 2; dy += 1)
                for (let dx = -2; dx <= 2; dx += 1) {
                    const next = ((row + dy) * GRID) + column + dx;
                    if (column + dx < 0 || column + dx >= GRID || !cells[next] || seen.has(next)) continue;
                    seen.add(next);
                    stack.push(next);
                }
        }
        boxes.push({ page: index, x: left / GRID, y: top / rows, width: (right - left) / GRID, height: (bottom - top) / rows });
    });
    return { page: index, share: changed / cells.length, boxes };
};

const RED = rgb(0.86, 0.15, 0.2);
const GREEN = rgb(0.05, 0.55, 0.3);

/** Both files side by side, with the changes marked. */
const makeReport = async (first: Uint8Array, second: Uint8Array, names: [string, string], changes: TextChange[]): Promise<Uint8Array> => {
    const report = await PDFDocument.create();
    const font = await report.embedFont(StandardFonts.Helvetica);
    const sources = await Promise.all([first, second].map((bytes) => loadUnprotectedPdf(bytes)));
    const sides = sources.map((doc, side) => {
        const layouts = pageLayoutsOf(doc);
        doc.getPages().forEach((page, index) => {
            for (const change of changes)
                for (const box of side === 0 ? change.beforeBoxes : change.afterBoxes) {
                    if (box.page !== index) continue;
                    const layout = layouts[index];
                    const place = viewportRectToPdfDraw(layout, { x: (box.x * layout.width) - 1, y: box.y * layout.height, width: (box.width * layout.width) + 2, height: box.height * layout.height });
                    page.drawRectangle({ x: place.x, y: place.y, width: place.width, height: place.height, rotate: { type: 'degrees', angle: place.rotateDeg } as never, color: side === 0 ? RED : GREEN, opacity: 0.28 });
                }
        });
        return layouts;
    });
    const fit = (text: string, width: number, face: PDFFont) => {
        // The report font has no letters outside Latin.
        let shown = text.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
        while (shown.length > 4 && face.widthOfTextAtSize(shown, 9) > width) shown = `${shown.slice(0, -4)}...`;
        return shown;
    };
    const copies = await Promise.all(sources.map(async (doc) => PDFDocument.load(await savePdf(doc, { updateFieldAppearances: false }), { updateMetadata: false })));
    const pages = await Promise.all(copies.map((doc) => report.embedPages(doc.getPages())));
    const count = Math.max(sides[0].length, sides[1].length);
    for (let index = 0; index < count; index += 1) {
        const sheet = report.addPage([842, 595]);
        for (const side of [0, 1]) {
            const x = side === 0 ? 20 : 431;
            sheet.drawText(fit(`${side === 0 ? 'Before' : 'After'}: ${names[side]}`, 330, font), { x, y: 572, size: 9, font, color: side === 0 ? RED : GREEN });
            const layout = sides[side][index];
            const source = pages[side][index];
            if (!layout || !source) { sheet.drawText('No such page', { x, y: 300, size: 11, font }); continue; }
            sheet.drawText(`Page ${index + 1}`, { x: x + 345, y: 572, size: 9, font });
            const scale = Math.min(391 / layout.width, 540 / layout.height);
            const [width, height] = [layout.width * scale, layout.height * scale];
            const y = 560 - height;
            // An embedded page does not carry its rotation, so it is turned here.
            const turn = { 0: [x, y], 90: [x, y + height], 180: [x + width, y + height], 270: [x + width, y] }[layout.rotation as 0 | 90 | 180 | 270];
            sheet.drawPage(source, { x: turn[0], y: turn[1], xScale: scale, yScale: scale, rotate: { type: 'degrees', angle: -layout.rotation } as never });
            sheet.drawRectangle({ x, y, width, height, borderWidth: 0.5, borderColor: rgb(0.6, 0.65, 0.75) });
        }
    }
    return savePdf(report);
};

export const run: Operation<CompareOptions> = async (files, options, { signal, onProgress }) => {
    if (files.length !== 2) throw new Error('Choose two PDFs to compare.');
    const bytes = [await readBytes(files[0]), await readBytes(files[1])];
    const docs = [await openPdfjs(bytes[0]), await openPdfjs(bytes[1])];
    try {
        onProgress({ label: 'Reading the text', fraction: 0.05 });
        const words = await Promise.all(bytes.map(async (file) => {
            const doc = await openPdfjs(file, undefined, true);
            try {
                return await readWords(doc);
            } finally {
                await doc.destroy();
            }
        }));
        throwIfAborted(signal);
        onProgress({ label: 'Looking for changes', fraction: 0.3 });
        const changes = compareWords(words[0], words[1], options);
        const visual: CompareDetails['visual'] = [];
        const pairs = Math.min(docs[0].numPages, docs[1].numPages);
        if (options.visual) {
            for (let index = 0; index < pairs; index += 1) {
                throwIfAborted(signal);
                onProgress({ label: `Comparing the look of page ${index + 1} of ${pairs}`, fraction: 0.35 + ((index / pairs) * 0.45) });
                const difference = await lookDifferent(docs[0], docs[1], index);
                if (!difference) continue;
                // Changed text also looks different; it is in the list already.
                const words = changes.flatMap((change) => [...change.beforeBoxes, ...change.afterBoxes]).filter((box) => box.page === index);
                difference.boxes = difference.boxes.filter((box) => coverage(box, words) < 0.35);
                if (difference.boxes.length > 0) visual.push(difference);
            }
        }
        onProgress({ label: 'Making the report', fraction: 0.85 });
        const report = await makeReport(bytes[0], bytes[1], [files[0].name, files[1].name], changes);
        const details: CompareDetails = { changes, visual, comparedLook: options.visual, pages: [docs[0].numPages, docs[1].numPages], words: [words[0].length, words[1].length] };
        const extra = docs[1].numPages - docs[0].numPages;
        const same = changes.length === 0 && visual.length === 0 && extra === 0;
        const warnings: string[] = [];
        if (extra !== 0) warnings.push(`The ${extra > 0 ? 'new' : 'old'} file has ${count(Math.abs(extra), 'more page')} than the ${extra > 0 ? 'old' : 'new'} one.`);
        if (words[0].length === 0 || words[1].length === 0) warnings.push(`${words[0].length === 0 ? files[0].name : files[1].name} has no text. If it is a scan, run OCR PDF on it first.`);
        return {
            outputs: [{ filename: `${baseNameOf(files[0].name)}-compared.pdf`, mimeType: 'application/pdf', bytes: report }],
            details,
            facts: same ? [{ label: 'Result', value: 'No differences' }] : [{ label: 'Text changes', value: String(changes.length) }, { label: 'Pages that look different', value: String(visual.length) }],
            warnings,
        };
    } finally {
        await Promise.all(docs.map((doc) => doc.destroy()));
    }
};
