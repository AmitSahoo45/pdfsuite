import type {
    Box, FigureBlock, LayoutBand, LayoutBlock, ListMark, PageContent, ParagraphBlock, TableBlock, TableCell, TextLine, TextRun, TextStyle,
} from '@/types/pdfLayout';

import { loadPdfjs, type PdfjsDocument, type PdfjsPage } from './pdfjs';

/**
 * Turns positioned PDF text into paragraphs, headings, lists, tables and columns.
 * Every converter (Word, Excel, PowerPoint, Markdown) and Translate builds on this one reading.
 */

type Matrix = number[];

const multiply = (m: Matrix, n: Matrix): Matrix => [
    (m[0] * n[0]) + (m[2] * n[1]), (m[1] * n[0]) + (m[3] * n[1]),
    (m[0] * n[2]) + (m[2] * n[3]), (m[1] * n[2]) + (m[3] * n[3]),
    (m[0] * n[4]) + (m[2] * n[5]) + m[4], (m[1] * n[4]) + (m[3] * n[5]) + m[5],
];

const median = (values: number[], fallback: number): number => {
    if (values.length === 0) return fallback;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
};

const union = (boxes: Box[]): Box => ({
    left: Math.min(...boxes.map((box) => box.left)),
    top: Math.min(...boxes.map((box) => box.top)),
    right: Math.max(...boxes.map((box) => box.right)),
    bottom: Math.max(...boxes.map((box) => box.bottom)),
});

const contains = (outer: Box, inner: Box, slack = 1): boolean => {
    const x = (inner.left + inner.right) / 2;
    const y = (inner.top + inner.bottom) / 2;
    return x >= outer.left - slack && x <= outer.right + slack && y >= outer.top - slack && y <= outer.bottom + slack;
};

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

// ---------------------------------------------------------------------------------------------
// Reading the page

interface Segment {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

interface PageMarks {
    horizontal: Segment[];
    vertical: Segment[];
    /** Boxes of drawings that are not straight rules. */
    drawings: (Box & { complex: boolean })[];
    images: Box[];
    /** Filled rectangles in drawing order. */
    fills: (Box & { color: string })[];
    /** Text colour for each visible character, in drawing order. */
    colors: string[];
    letters: string;
}

const toHex = (args: unknown): string => {
    const values = args as ArrayLike<number | string> | string | null;
    if (typeof values === 'string') return values;
    if (values && typeof values[0] === 'string') return values[0];
    if (!values || values.length < 3) return '#000000';
    return `#${[0, 1, 2].map((index) => Math.round(Number(values[index])).toString(16).padStart(2, '0')).join('')}`;
};

const plain = (text: string): string => text.normalize('NFKC').replace(/\s+/g, '');

/** Walks the drawing commands for rules, pictures and text colours, which the text layer does not have. */
const readMarks = async (page: PdfjsPage, base: Matrix): Promise<PageMarks> => {
    const { OPS } = await loadPdfjs();
    const list = await page.getOperatorList();
    const marks: PageMarks = { horizontal: [], vertical: [], drawings: [], images: [], fills: [], colors: [], letters: '' };
    let matrix = base;
    let fill = '#000000';
    const stack: { matrix: Matrix; fill: string }[] = [];

    const place = (x: number, y: number) => [(matrix[0] * x) + (matrix[2] * y) + matrix[4], (matrix[1] * x) + (matrix[3] * y) + matrix[5]];
    const boxOf = (x1: number, y1: number, x2: number, y2: number): Box => {
        const corners = [place(x1, y1), place(x2, y1), place(x1, y2), place(x2, y2)];
        return {
            left: Math.min(...corners.map(([x]) => x)), right: Math.max(...corners.map(([x]) => x)),
            top: Math.min(...corners.map(([, y]) => y)), bottom: Math.max(...corners.map(([, y]) => y)),
        };
    };
    const rule = (box: Box) => {
        const width = box.right - box.left;
        const height = box.bottom - box.top;
        const y = (box.top + box.bottom) / 2;
        const x = (box.left + box.right) / 2;
        if (height <= 2.5 && width > 4) marks.horizontal.push({ x1: box.left, x2: box.right, y1: y, y2: y });
        else if (width <= 2.5 && height > 4) marks.vertical.push({ x1: x, x2: x, y1: box.top, y2: box.bottom });
    };

    const path = (kind: number, data: ArrayLike<number>) => {
        const stroked = kind === OPS.stroke || kind === OPS.closeStroke || kind === OPS.fillStroke || kind === OPS.eoFillStroke || kind === OPS.closeFillStroke || kind === OPS.closeEOFillStroke;
        if (kind === OPS.endPath) return;
        let points: number[][] = [];
        let curved = false;
        const finish = (closed: boolean) => {
            if (points.length < 2) {
                points = [];
                return;
            }
            const xs = points.map(([x]) => x);
            const ys = points.map(([, y]) => y);
            const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
            const straight = !curved && points.every(([x, y], index) => index === 0 || Math.abs(x - points[index - 1][0]) < 0.6 || Math.abs(y - points[index - 1][1]) < 0.6);
            if (kind !== OPS.stroke && kind !== OPS.closeStroke && straight && box.right - box.left > 6 && box.bottom - box.top > 6) marks.fills.push({ ...box, color: fill });
            if (box.right - box.left <= 2.5 || box.bottom - box.top <= 2.5) {
                rule(box);
            } else if (straight && stroked) {
                const loop = closed ? [...points, points[0]] : points;
                for (let index = 1; index < loop.length; index += 1) {
                    const [[x1, y1], [x2, y2]] = [loop[index - 1], loop[index]];
                    rule({ left: Math.min(x1, x2), right: Math.max(x1, x2), top: Math.min(y1, y2), bottom: Math.max(y1, y2) });
                }
            } else {
                marks.drawings.push({ ...box, complex: !straight });
            }
            points = [];
            curved = false;
        };
        for (let at = 0; at < data.length;) {
            const code = data[at];
            if (code === 0) {
                finish(false);
                points.push(place(data[at + 1], data[at + 2]));
                at += 3;
            } else if (code === 1) {
                points.push(place(data[at + 1], data[at + 2]));
                at += 3;
            } else if (code === 2) {
                points.push(place(data[at + 5], data[at + 6]));
                curved = true;
                at += 7;
            } else if (code === 3) {
                finish(true);
                at += 1;
            } else {
                break;
            }
        }
        finish(false);
    };

    list.fnArray.forEach((operation, index) => {
        const args = list.argsArray[index];
        switch (operation) {
            case OPS.save: stack.push({ matrix, fill }); break;
            case OPS.restore: ({ matrix, fill } = stack.pop() ?? { matrix: base, fill: '#000000' }); break;
            case OPS.transform: matrix = multiply(matrix, args); break;
            case OPS.paintFormXObjectBegin:
                stack.push({ matrix, fill });
                if (args?.[0]) matrix = multiply(matrix, args[0]);
                break;
            case OPS.paintFormXObjectEnd: ({ matrix, fill } = stack.pop() ?? { matrix: base, fill: '#000000' }); break;
            case OPS.setFillRGBColor: fill = toHex(args); break;
            case OPS.constructPath: {
                const data = args?.[1]?.[0];
                if (data) path(args[0], data);
                break;
            }
            case OPS.paintImageXObject:
            case OPS.paintInlineImageXObject:
            case OPS.paintImageMaskXObject: marks.images.push(boxOf(0, 0, 1, 1)); break;
            case OPS.showText:
                for (const glyph of args[0] as (number | { unicode?: string })[]) {
                    if (typeof glyph === 'number' || !glyph?.unicode) continue;
                    const letters = plain(glyph.unicode);
                    marks.letters += letters;
                    for (let count = 0; count < letters.length; count += 1) marks.colors.push(fill);
                }
                break;
            default:
        }
    });
    return marks;
};

const readFont = (page: PdfjsPage, id: string): Omit<TextStyle, 'size' | 'color'> => {
    let font: { name?: string; bold?: boolean; black?: boolean; italic?: boolean; isMonospace?: boolean } = {};
    try {
        font = page.commonObjs.get(id) ?? {};
    } catch {
        // A font that never loaded still gets a sensible default.
    }
    const name = (font.name ?? '').replace(/^[A-Z]{6}\+/, '');
    return {
        font: name.replace(/[-,_ ]?(bold|italic|oblique|regular|roman|light|medium|semibold|black|heavy|mt|ps|psmt|it|bd)+$/gi, '').replace(/([a-z])([A-Z])/g, '$1 $2') || 'Arial',
        bold: Boolean(font.bold || font.black) || /bold|black|heavy|semibold|-bd|CMBX|-medi/i.test(name),
        italic: Boolean(font.italic) || /ital|oblique|-it\b|CMTI/i.test(name),
        mono: Boolean(font.isMonospace) || /mono|courier|consol|CMTT/i.test(name),
    };
};

/** Symbol fonts without a Unicode table: at the start of a line they are bullets, elsewhere noise. */
const cleanText = (text: string, previous: TextRun | undefined, baseline: number): string => {
    if (!/[\ue000-\uf8ff\ufffd\u0000-\u0008]/.test(text)) return text;
    const starts = !previous || Math.abs(previous.baseline - baseline) > 2;
    const cleaned = text.replace(/[\ue000-\uf8ff\ufffd\u0000-\u0008]+/g, '\u0000');
    return cleaned.replace(/^\s*\u0000\s*/, starts ? '\u2022 ' : ' ').replaceAll('\u0000', '');
};

const readRuns = async (page: PdfjsPage, base: Matrix, marks: PageMarks): Promise<{ runs: TextRun[]; rotated: TextRun[] }> => {
    const content = await page.getTextContent();
    const fonts = new Map<string, Omit<TextStyle, 'size' | 'color'>>();
    const runs: TextRun[] = [];
    const rotated: TextRun[] = [];
    // pdf.js leaves the unit of the page out of the length of a text.
    const unit = Math.hypot(base[0], base[1]);
    let at = 0;

    for (const item of content.items) {
        if (!('str' in item) || !item.str) continue;
        const letters = plain(item.str);
        let color = '#000000';
        if (letters) {
            // Both lists follow drawing order; a short search heals small differences.
            const found = marks.letters.startsWith(letters, at) ? at : marks.letters.slice(at, at + 400).indexOf(letters);
            const position = found < 0 ? -1 : found === at ? at : at + found;
            if (position >= 0) {
                color = marks.colors[position];
                at = position + letters.length;
            }
        }
        const matrix = multiply(base, item.transform);
        const length = item.width * unit;
        const size = Math.hypot(matrix[2], matrix[3]) || item.height;
        if (!item.str.trim() || size < 0.5) continue;
        if (!fonts.has(item.fontName)) fonts.set(item.fontName, readFont(page, item.fontName));
        const { ascent = 0.8, descent = -0.2 } = content.styles[item.fontName] ?? {};
        const rise = Math.min(1.1, ascent || 0.8) * size;
        const drop = Math.min(0.4, Math.abs(descent || 0.2)) * size;
        const text = cleanText(item.str, runs[runs.length - 1], matrix[5]);
        if (!text.trim()) continue;
        const run: TextRun = {
            text,
            style: { ...fonts.get(item.fontName)!, size: Math.round(size * 10) / 10, color },
            baseline: matrix[5], left: matrix[4], right: matrix[4] + length, top: matrix[5] - rise, bottom: matrix[5] + drop,
        };
        const angle = Math.atan2(matrix[1], matrix[0]);
        if (Math.abs(angle) < 0.05) {
            runs.push(run);
            continue;
        }
        const [endX, endY] = [matrix[4] + (Math.cos(angle) * length), matrix[5] + (Math.sin(angle) * length)];
        rotated.push({
            ...run, angle: (angle * 180) / Math.PI,
            left: Math.min(matrix[4], endX) - (size / 2), right: Math.max(matrix[4], endX) + (size / 2),
            top: Math.min(matrix[5], endY) - (size / 2), bottom: Math.max(matrix[5], endY) + (size / 2),
        });
    }

    // Some files fake bold by drawing the same text twice, a hair apart.
    const seen = new Map<string, TextRun>();
    const unique = runs.filter((run) => {
        const key = `${run.text}|${Math.round(run.left / 2)}|${Math.round(run.baseline / 2)}`;
        const twin = seen.get(key);
        if (twin) twin.style.bold = true;
        else seen.set(key, run);
        return !twin;
    });
    return { runs: unique, rotated };
};

// ---------------------------------------------------------------------------------------------
// Lines

const buildLines = (runs: TextRun[]): TextLine[] => {
    const rows: TextRun[][] = [];
    for (const run of [...runs].sort((a, b) => a.baseline - b.baseline || a.left - b.left)) {
        // Superscripts sit off the baseline but inside the row.
        const row = rows.slice(-6).reverse().find((candidate) => {
            const main = candidate.reduce((a, b) => (b.style.size > a.style.size ? b : a));
            return Math.abs(main.baseline - run.baseline) < Math.max(main.style.size, run.style.size) * 0.4
                && Math.min(main.bottom, run.bottom) - Math.max(main.top, run.top) > Math.min(main.style.size, run.style.size) * 0.4;
        });
        if (row) row.push(run);
        else rows.push([run]);
    }

    const lines: TextLine[] = [];
    for (const row of rows) {
        row.sort((a, b) => a.left - b.left);
        let current: TextRun[] = [];
        const flush = () => {
            if (current.length === 0) return;
            const size = Math.max(...current.map((run) => run.style.size));
            const main = current.find((run) => run.style.size === size)!;
            lines.push({ ...union(current), runs: current, baseline: main.baseline, size });
            current = [];
        };
        for (const run of row) {
            const last = current[current.length - 1];
            if (last && run.left - last.right > Math.max(last.style.size, run.style.size) * 0.95) flush();
            current.push(run);
        }
        flush();
    }
    return lines.sort((a, b) => a.baseline - b.baseline || a.left - b.left);
};

/** Joins runs with the spaces that the positions show but the text does not have. */
export const textOfRuns = (runs: TextRun[]): string => {
    let text = '';
    let last: TextRun | null = null;
    const ordered = runs.some((run) => RTL.test(run.text)) ? orderRightToLeft(runs) : runs;
    for (const run of ordered) {
        if (last) text += gapBetween(last, run);
        text += run.text;
        last = run;
    }
    return text.replace(/[ \t]+/g, ' ').trim();
};

const orderRightToLeft = (runs: TextRun[]): TextRun[] => {
    const rows: TextRun[][] = [];
    for (const run of runs) {
        const row = rows[rows.length - 1];
        if (row && Math.abs(row[0].baseline - run.baseline) < run.style.size * 0.5) row.push(run);
        else rows.push([run]);
    }
    return rows.flatMap((row) => [...row].sort((a, b) => b.left - a.left));
};

/** Every run with the text it adds, so formats can differ inside a word; line-end hyphens are healed. */
export const joinRuns = (runs: TextRun[]): { text: string; run: TextRun }[] => {
    const joined: { text: string; run: TextRun }[] = [];
    let last: TextRun | null = null;
    for (const run of runs) {
        const nextRow = last !== null && run.baseline - last.baseline > run.style.size * 0.5;
        const cut = nextRow && /\p{Ll}[-\u2010]$/u.test(last!.text) && /^\p{Ll}/u.test(run.text);
        const before = joined[joined.length - 1];
        if (cut) before.text = before.text.slice(0, -1);
        joined.push({ text: `${last && !cut ? gapBetween(last, run) : ''}${run.text}`, run });
        last = run;
    }
    return joined;
};

const gapBetween = (last: TextRun, run: TextRun): string => {
    if (/\s$/.test(last.text) || /^\s/.test(run.text)) return '';
    const sameRow = Math.abs(run.baseline - last.baseline) < Math.max(run.style.size, last.style.size) * 0.5;
    if (!sameRow) {
        // A word cut at the end of a line grows back together.
        return CJK.test(last.text.slice(-1)) && CJK.test(run.text[0]) ? '' : ' ';
    }
    const gap = Math.max(run.left - last.right, last.left - run.right);
    return gap > Math.min(run.style.size, last.style.size) * 0.12 ? ' ' : '';
};

// ---------------------------------------------------------------------------------------------
// Tables

const mergeClose = (values: number[], slack: number): number[] => {
    const merged: number[][] = [];
    for (const value of [...values].sort((a, b) => a - b)) {
        const group = merged[merged.length - 1];
        if (group && value - group[group.length - 1] <= slack) group.push(value);
        else merged.push([value]);
    }
    return merged.map((group) => group.reduce((sum, value) => sum + value, 0) / group.length);
};

const cellOf = (lines: TextLine[], box: Box): TableCell => {
    const runs = lines.flatMap((line) => line.runs);
    const content = runs.length > 0 ? union(runs) : box;
    const before = content.left - box.left;
    const after = box.right - content.right;
    return {
        runs, text: textOfRuns(runs), box, columnSpan: 1, rowSpan: 1,
        align: runs.length === 0 || before <= after + 6 && before < 12 ? 'left' : Math.abs(before - after) < 6 ? 'center' : before > after ? 'right' : 'left',
    };
};

type Gap = { from: number; to: number };

/** Removes a stretch of text from the empty strips it covers. */
const narrowGaps = (gaps: Gap[], line: Box): Gap[] => gaps.flatMap(({ from, to }) => {
    if (line.right <= from || line.left >= to) return [{ from, to }];
    const parts = [];
    if (line.left - from > 4) parts.push({ from, to: line.left });
    if (to - line.right > 4) parts.push({ from: line.right, to });
    return parts;
});

/** Some tables rule only the outer columns; aligned numbers inside a cell are columns as well. */
const splitOpenColumns = (xs: number[], grid: (TableCell | null)[][]) => {
    for (let column = xs.length - 2; column >= 0; column -= 1) {
        const single = grid.map((row) => row[column]).filter((cell): cell is TableCell => Boolean(cell && cell.columnSpan === 1 && cell.rowSpan === 1 && cell.text));
        const pieces = new Map(single.map((cell) => [cell, buildLines(cell.runs)]));
        // One line per cell, several pieces in it: the sign of a hidden column.
        const split = single.filter((cell) => pieces.get(cell)!.length > 1 && rowsOf(pieces.get(cell)!).length === 1);
        if (split.length < 3 || split.length < single.length * 0.5) continue;
        let gaps: Gap[] = [{ from: xs[column], to: xs[column + 1] }];
        for (const cell of split) for (const piece of pieces.get(cell)!) gaps = narrowGaps(gaps, piece);
        const inner = gaps.filter(({ from, to }) => from > xs[column] + 1 && to < xs[column + 1] - 1 && split.every((cell) => pieces.get(cell)!.some((piece) => piece.right <= from + 1 || piece.left >= to - 1)));
        if (inner.length === 0) continue;

        const edges = [xs[column], ...inner.map(({ from, to }) => (from + to) / 2), xs[column + 1]];
        xs.splice(column, 2, ...edges);
        for (const row of grid) {
            const cell = row[column];
            if (!cell) {
                row.splice(column, 1, ...Array<null>(edges.length - 1).fill(null));
                const owner = row.slice(0, column).reverse().find(Boolean);
                if (owner && owner.columnSpan > 1) owner.columnSpan += edges.length - 2;
                continue;
            }
            const lines = pieces.get(cell);
            const crosses = !lines || lines.some((line) => inner.some(({ from, to }) => line.left < from && line.right > to));
            if (crosses || cell.rowSpan > 1 || cell.columnSpan > 1) {
                cell.columnSpan += edges.length - 2;
                row.splice(column, 1, cell, ...Array<null>(edges.length - 2).fill(null));
            } else {
                row.splice(column, 1, ...edges.slice(1).map((right, index) => cellOf(
                    lines.filter((line) => (line.left + line.right) / 2 > edges[index] && (line.left + line.right) / 2 <= right),
                    { ...cell.box, left: edges[index], right },
                )));
            }
        }
    }
};

/** Some tables rule only every few rows. When all cells hold the same number of lines at the same heights, each is a row. */
const splitOpenRows = (grid: (TableCell | null)[][]) => {
    for (let index = grid.length - 1; index >= 0; index -= 1) {
        const row = grid[index];
        const filled = row.filter((cell): cell is TableCell => Boolean(cell?.text));
        if (filled.length < 3 || filled.some((cell) => cell.rowSpan > 1)) continue;
        const lines = new Map(filled.map((cell) => [cell, rowsOf(buildLines(cell.runs))]));
        const count = Math.max(...[...lines.values()].map((list) => list.length));
        const full = filled.filter((cell) => lines.get(cell)!.length === count);
        if (count < 2 || full.length < filled.length * 0.75) continue;
        const heights = lines.get(full[0])!.map(([line]) => line.baseline);
        const level = full.every((cell) => lines.get(cell)!.every(([line], at) => Math.abs(line.baseline - heights[at]) < line.size * 0.5));
        // Two wrapped headings also have two lines each; numbers in most cells show that these are records.
        const records = count > 2 || filled.filter((cell) => /\d/.test(cell.text)).length > filled.length * 0.6;
        if (!level || !records) continue;
        grid.splice(index, 1, ...heights.map((height, at) => row.map((cell) => {
            if (!cell) return null;
            const top = at === 0 ? cell.box.top : (heights[at - 1] + height) / 2 - 3;
            const bottom = at === count - 1 ? cell.box.bottom : (height + heights[at + 1]) / 2 - 3;
            const own = (lines.get(cell) ?? []).flat().filter((line) => Math.abs(line.baseline - height) < line.size * 0.5);
            return { ...cellOf(own, { ...cell.box, top, bottom }), columnSpan: cell.columnSpan, align: cell.align };
        })));
    }
};

/** Double rules and check boxes leave slivers without text between the real columns. */
export const dropEmptyColumns = (xs: number[], grid: (TableCell | null)[][], narrowerThan = Infinity) => {
    for (let column = xs.length - 2; column >= 0 && xs.length > 2; column -= 1) {
        if (xs[column + 1] - xs[column] >= narrowerThan) continue;
        if (grid.some((row) => row[column]?.text)) continue;
        for (const row of grid) {
            const cell = row[column];
            if (cell && cell.columnSpan > 1) {
                row[column + 1] = { ...cell, columnSpan: cell.columnSpan - 1 };
            } else if (!cell) {
                for (let owner = column - 1; owner >= 0; owner -= 1) {
                    const before = row[owner];
                    if (!before) continue;
                    if (owner + before.columnSpan > column) before.columnSpan -= 1;
                    break;
                }
            }
            row.splice(column, 1);
        }
        xs.splice(column === 0 ? 1 : column, 1);
    }
};

/** Tables drawn with lines: the rules themselves are the grid. */
const ruledTables = (marks: PageMarks, lines: TextLine[]): { table: TableBlock; used: Set<TextLine> }[] => {
    const slack = 3;
    const rules = [
        ...marks.horizontal.map((rule) => ({ ...rule, flat: true })),
        ...marks.vertical.map((rule) => ({ ...rule, flat: false })),
    ];
    if (rules.length > 6000) return [];

    // Rules that touch belong to the same table.
    const parent = rules.map((_, index) => index);
    const find = (index: number): number => {
        let root = index;
        while (parent[root] !== root) root = parent[root];
        while (parent[index] !== root) [parent[index], index] = [root, parent[index]];
        return root;
    };
    const horizontals = rules.map((rule, index) => ({ rule, index })).filter(({ rule }) => rule.flat).sort((a, b) => a.rule.y1 - b.rule.y1);
    rules.forEach((vertical, index) => {
        if (vertical.flat) return;
        for (const { rule, index: other } of horizontals) {
            if (rule.y1 < vertical.y1 - slack) continue;
            if (rule.y1 > vertical.y2 + slack) break;
            if (rule.x1 - slack <= vertical.x1 && rule.x2 + slack >= vertical.x1) parent[find(other)] = find(index);
        }
    });

    const groups = new Map<number, typeof rules>();
    rules.forEach((rule, index) => groups.set(find(index), [...(groups.get(find(index)) ?? []), rule]));

    const tables: { table: TableBlock; used: Set<TextLine> }[] = [];
    for (const group of groups.values()) {
        const xs = mergeClose(group.filter((rule) => !rule.flat).map((rule) => rule.x1), slack);
        const ys = mergeClose(group.filter((rule) => rule.flat).map((rule) => rule.y1), slack);
        // Header rows are often open at the sides, so the ends of long rules count as edges too.
        const flats = group.filter((rule) => rule.flat);
        if (xs.length > 0 && flats.length > 0) {
            const left = Math.min(...flats.map((rule) => rule.x1));
            const right = Math.max(...flats.map((rule) => rule.x2));
            if (left < xs[0] - 10) xs.unshift(left);
            if (right > xs[xs.length - 1] + 10) xs.push(right);
        }
        const columns = xs.length - 1;
        const rowCount = ys.length - 1;
        if (columns < 1 || rowCount < 1 || columns * rowCount < 3) continue;

        const box = { left: xs[0], right: xs[columns], top: ys[0], bottom: ys[rowCount] };
        const inside = lines.filter((line) => contains(box, line));
        if (inside.length < 2) continue;

        const wall = (x: number, top: number, bottom: number) => group.some((rule) => !rule.flat && Math.abs(rule.x1 - x) <= slack && rule.y1 <= top + ((bottom - top) * 0.35) && rule.y2 >= bottom - ((bottom - top) * 0.35));
        const floor = (y: number, left: number, right: number) => group.some((rule) => rule.flat && Math.abs(rule.y1 - y) <= slack && rule.x1 <= left + ((right - left) * 0.35) && rule.x2 >= right - ((right - left) * 0.35));

        const grid: (TableCell | null | undefined)[][] = Array.from({ length: rowCount }, () => Array(columns).fill(undefined));
        const used = new Set<TextLine>();
        for (let row = 0; row < rowCount; row += 1) {
            for (let column = 0; column < columns; column += 1) {
                if (grid[row][column] !== undefined) continue;
                let columnSpan = 1;
                while (column + columnSpan < columns && grid[row][column + columnSpan] === undefined && !wall(xs[column + columnSpan], ys[row], ys[row + 1])) columnSpan += 1;
                let rowSpan = 1;
                while (row + rowSpan < rowCount && !floor(ys[row + rowSpan], xs[column], xs[column + columnSpan])
                    && grid[row + rowSpan].slice(column, column + columnSpan).every((cell) => cell === undefined)) rowSpan += 1;
                for (let y = row; y < row + rowSpan; y += 1) for (let x = column; x < column + columnSpan; x += 1) grid[y][x] = null;
                const area = { left: xs[column], right: xs[column + columnSpan], top: ys[row], bottom: ys[row + rowSpan] };
                const content = inside.filter((line) => !used.has(line) && contains(area, line));
                content.forEach((line) => used.add(line));
                grid[row][column] = { ...cellOf(content, area), columnSpan, rowSpan };
            }
        }
        splitOpenColumns(xs, grid as (TableCell | null)[][]);
        splitOpenRows(grid as (TableCell | null)[][]);
        dropEmptyColumns(xs, grid as (TableCell | null)[][], 12);
        const cells = grid.flat().filter((cell): cell is TableCell => Boolean(cell));
        const filled = cells.filter((cell) => cell.text).length;
        // Two filled cells or fewer is a frame around text, not a table.
        if (filled < 3 || cells.length < 3) continue;
        tables.push({ table: { kind: 'table', box, columns: xs, rows: grid as (TableCell | null)[][], ruled: true }, used });
    }
    return tables;
};

const rowsOf = (lines: TextLine[]): TextLine[][] => {
    const rows: TextLine[][] = [];
    for (const line of lines) {
        const row = rows[rows.length - 1];
        if (row && Math.abs(row[0].baseline - line.baseline) < Math.min(row[0].size, line.size) * 0.45) row.push(line);
        else rows.push([line]);
    }
    rows.forEach((row) => row.sort((a, b) => a.left - b.left));
    return rows;
};

/** Tables made only of aligned text: neighbouring rows whose pieces leave the same gaps empty. */
const alignedTables = (lines: TextLine[]): { table: TableBlock; used: Set<TextLine> }[] => {
    const rows = rowsOf(lines);
    const tables: { table: TableBlock; used: Set<TextLine> }[] = [];

    const isProse = (block: TextLine[][]): boolean => {
        const long = block.flat().filter((line) => textOfRuns(line.runs).length > 34).length;
        return long > block.flat().length * 0.3;
    };

    let start = 0;
    while (start < rows.length) {
        if (rows[start].length < 2) {
            start += 1;
            continue;
        }
        let end = start;
        let gaps: Gap[] = [{ from: -Infinity, to: Infinity }];
        const narrow = (row: TextLine[], current: Gap[]) => row.reduce(narrowGaps, current);
        const inner = (list: typeof gaps) => list.filter(({ from, to }) => Number.isFinite(from) && Number.isFinite(to));

        while (end < rows.length) {
            const row = rows[end];
            const previous = end > start ? rows[end - 1] : null;
            const size = median(row.map((line) => line.size), 10);
            if (previous && row[0].top - Math.max(...previous.map((line) => line.bottom)) > size * 2.2) break;
            const next = narrow(row, gaps);
            if (previous && inner(next).length < 1) break;
            // A single piece may be a wrapped cell, but only when it keeps every column gap open.
            if (previous && row.length === 1 && (inner(next).length < inner(gaps).length || row[0].right - row[0].left > 220)) break;
            gaps = next;
            end += 1;
        }
        while (end > start && rows[end - 1].length === 1) end -= 1;

        const block = rows.slice(start, end);
        const extent = block.length > 0 ? union(block.flat()) : { left: 0, right: 0, top: 0, bottom: 0 };
        const columnsFound = inner(gaps).filter(({ from, to }) => from >= extent.left && to <= extent.right);
        const multi = block.filter((row) => row.length >= 2).length;
        const enough = block.length >= 3 || (block.length === 2 && columnsFound.length >= 2);
        if (!enough || columnsFound.length < 1 || multi < block.length * 0.55 || isProse(block)) {
            start += 1;
            continue;
        }

        const box = extent;
        const edges = [box.left - 2, ...columnsFound.map(({ from, to }) => (from + to) / 2), box.right + 2];
        const used = new Set(block.flat());
        const cells: (TableCell | null)[][] = [];
        block.forEach((row, index) => {
            const top = index === 0 ? box.top : (Math.max(...block[index - 1].map((line) => line.bottom)) + Math.min(...row.map((line) => line.top))) / 2;
            const bottom = index === block.length - 1 ? box.bottom : (Math.max(...row.map((line) => line.bottom)) + Math.min(...block[index + 1].map((line) => line.top))) / 2;
            const made = edges.slice(1).map((right, column) => {
                const area = { left: edges[column], right, top, bottom };
                return cellOf(row.filter((line) => (line.left + line.right) / 2 > area.left && (line.left + line.right) / 2 <= right), area);
            });
            // A row without its first cell and close to the row above continues that row.
            const previous = cells[cells.length - 1];
            const tight = index > 0 && Math.min(...row.map((line) => line.top)) - Math.max(...block[index - 1].map((line) => line.bottom)) < row[0].size * 0.35;
            if (previous && !made[0].text && previous[0]?.text && tight && made.filter((cell) => cell.text).length <= Math.ceil(made.length / 3)) {
                made.forEach((cell, column) => {
                    const target = previous[column];
                    if (!target || !cell.text) return;
                    target.runs.push(...cell.runs);
                    target.text = textOfRuns(target.runs);
                });
            } else {
                cells.push(made);
            }
        });
        // Numbers line up on the right; headings above them follow.
        edges.slice(1).forEach((_, column) => {
            const filled = cells.map((row) => row[column]).filter((cell): cell is TableCell => Boolean(cell?.text));
            const rights = filled.map((cell) => union(cell.runs).right);
            const lefts = filled.map((cell) => union(cell.runs).left);
            const agree = (values: number[]) => values.filter((value) => Math.abs(value - median(values, 0)) < 2.5).length;
            const align = filled.length > 1 && agree(rights) > agree(lefts) ? 'right' : 'left';
            filled.forEach((cell) => { cell.align = align; });
        });
        tables.push({ table: { kind: 'table', box, columns: edges, rows: cells, ruled: false }, used });
        start = end;
    }
    return tables;
};

// ---------------------------------------------------------------------------------------------
// Figures

const findFigures = (marks: PageMarks, tables: TableBlock[], width: number, height: number): Box[] => {
    const page = width * height;
    const area = (box: Box) => (box.right - box.left) * (box.bottom - box.top);
    const pictures = marks.images
        .map((box) => ({ left: Math.max(0, box.left), top: Math.max(0, box.top), right: Math.min(width, box.right), bottom: Math.min(height, box.bottom) }))
        .filter((box) => box.right - box.left > 12 && box.bottom - box.top > 12 && area(box) < page * 0.9);

    const drawings = marks.drawings.filter((box) => area(box) < page * 0.5 && !tables.some((table) => contains(table.box, box)));
    let clusters = drawings.map((box) => ({ box: { ...box } as Box, count: 1, complex: box.complex ? 1 : 0 }));
    if (clusters.length < 1500) {
        for (let merged = true; merged;) {
            merged = false;
            const next: typeof clusters = [];
            for (const cluster of clusters) {
                const near = next.find(({ box }) => cluster.box.left < box.right + 8 && cluster.box.right > box.left - 8 && cluster.box.top < box.bottom + 8 && cluster.box.bottom > box.top - 8);
                if (near) {
                    near.box = union([near.box, cluster.box]);
                    near.count += cluster.count;
                    near.complex += cluster.complex;
                    merged = true;
                } else {
                    next.push(cluster);
                }
            }
            clusters = next;
        }
    } else {
        clusters = [];
    }
    const charts = clusters
        .filter(({ box, count, complex }) => count >= 8 && complex >= 3 && area(box) > page * 0.015 && area(box) < page * 0.75)
        .map(({ box }) => ({ left: box.left - 2, top: box.top - 2, right: box.right + 2, bottom: box.bottom + 2 }));

    // Pictures cut into strips come back as one.
    let boxes = [...pictures, ...charts];
    for (let merged = true; merged;) {
        merged = false;
        const next: Box[] = [];
        for (const box of boxes) {
            const near = next.findIndex((other) => box.left < other.right + 1.5 && box.right > other.left - 1.5 && box.top < other.bottom + 1.5 && box.bottom > other.top - 1.5);
            if (near >= 0) {
                next[near] = union([next[near], box]);
                merged = true;
            } else {
                next.push(box);
            }
        }
        boxes = next;
    }
    return boxes.filter((box) => area(box) > 400);
};

// ---------------------------------------------------------------------------------------------
// Reading order and paragraphs

type Item = { box: Box; line?: TextLine; block?: LayoutBlock };

/** Finds the strip between two columns. A few items such as titles may cross it. */
const findGutter = (items: Item[], region: Box): number | null => {
    const width = region.right - region.left;
    if (items.length < 8 || width < 120) return null;
    const size = median(items.flatMap(({ line }) => (line ? [line.size] : [])), 10);
    let best: { cross: number; from: number; to: number } | null = null;
    let open = false;
    for (let x = region.left + (width * 0.15); x <= region.right - (width * 0.15); x += 1) {
        const left = items.filter(({ box }) => box.right <= x + 0.5);
        const right = items.filter(({ box }) => box.left >= x - 0.5);
        const cross = items.length - left.length - right.length;
        const enough = left.length >= 4 && right.length >= 4 && cross <= Math.max(1, items.length * 0.18);
        const a = enough ? union(left.map(({ box }) => box)) : null;
        const b = enough ? union(right.map(({ box }) => box)) : null;
        const shared = a && b ? Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) : 0;
        const good = a && b && shared > size * 4 && shared > Math.min(a.bottom - a.top, b.bottom - b.top) * 0.5;
        if (!good) {
            open = false;
        } else if (!best || cross < best.cross || (cross === best.cross && !open && best.to - best.from < 6)) {
            best = { cross, from: x, to: x };
            open = true;
        } else if (open && cross === best.cross) {
            best.to = x;
        } else {
            open = false;
        }
    }
    return best && best.to - best.from >= Math.min(6, size * 0.5) ? (best.from + best.to) / 2 : null;
};

const BULLET = /^([\u2022\u25e6\u25aa\u25cf\u25cb\u25a0\u2023\u2043\u00b7\u2013\u2014*-])(?=\s|$)|^([\u2022\u25aa\u25cf\u25a0\u2023])(?=\p{L})/u;
const NUMBER = /^(\(?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)])\s/;

const listMark = (line: TextLine, left: number): ListMark | null => {
    const text = textOfRuns(line.runs);
    const bullet = BULLET.exec(text);
    const mark = bullet ?? NUMBER.exec(text);
    if (!mark || (!bullet && text.length < 4)) return null;
    return { ordered: !bullet, marker: mark[1] ?? mark[2], level: Math.min(3, Math.max(0, Math.round((line.left - left) / 18))) };
};

const isBold = (line: TextLine): boolean => {
    const total = line.runs.reduce((sum, run) => sum + run.text.length, 0);
    return line.runs.reduce((sum, run) => sum + (run.style.bold ? run.text.length : 0), 0) > total * 0.8;
};

/** Type that is this much larger than the text is a heading. */
export const LARGER = 1.14;

const buildParagraphs = (lines: TextLine[], column: Box, body: number): ParagraphBlock[] => {
    const rows = rowsOf(lines);
    const pitches = rows.slice(1).map((row, index) => row[0].baseline - rows[index][0].baseline).filter((gap) => gap > 0 && gap < body * 2.2);
    const pitch = median(pitches, body * 1.25);
    const width = column.right - column.left;

    const groups: { lines: TextLine[]; list: ListMark | null }[] = [];
    let previous: TextLine[] | null = null;
    for (const row of rows) {
        const [line] = row;
        const list = listMark(line, column.left);
        const group = groups[groups.length - 1];
        const before = previous?.[previous.length - 1];
        const sameSize = before && Math.abs(before.size - line.size) <= Math.max(before.size, line.size) * 0.12;
        const gap = before ? line.baseline - before.baseline : 0;
        const wide = gap > Math.max(pitch * 1.28, line.size * 1.1) && gap > line.size * 1.45;
        const ended = before && before.right < column.right - Math.max(width * 0.14, line.size * 4) && /[.!?:।؟。]["'”’)]*$/.test(textOfRuns(before.runs));
        const veryShort = before && previous!.length === 1 && before.right - before.left < width * 0.45 && !group?.list;
        const indented = before && previous && group && !group.list && line.left - previous[0].left > line.size * 0.8 && group.lines.length > 1;
        const joins = group && before && sameSize && !wide && !list && !ended && !indented && !veryShort && isBold(before) === isBold(line);
        if (joins) group.lines.push(...row);
        else groups.push({ lines: [...row], list });
        previous = row;
    }

    return groups.map(({ lines: own, list }) => {
        const box = union(own);
        const runs = own.flatMap((line) => line.runs);
        const size = median(runs.flatMap((run) => Array<number>(Math.max(1, Math.min(40, run.text.length))).fill(run.style.size)), body);
        const text = textOfRuns(runs);
        const middle = Math.abs(((box.left + box.right) / 2) - ((column.left + column.right) / 2));
        const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
        const lefts = own.map((line) => line.left);
        const rights = own.map((line) => line.right);
        const centers = own.map((line) => (line.left + line.right) / 2);
        let align: ParagraphBlock['align'] = 'left';
        if (own.length > 3 && spread(lefts.slice(1)) < 3 && spread(rights.slice(0, -1)) < 3) align = 'justify';
        else if (box.left - column.left > 12 && middle < 4 && spread(centers) < 4) align = 'center';
        else if (box.left - column.left > width * 0.3 && column.right - box.right < 4 && spread(rights) < 3) align = 'right';
        if (RTL.test(text) && align === 'left') align = 'right';

        const bold = own.every(isBold);
        // "1. Introduction" in bold is a heading with its number, not a list item.
        const numbered = list?.ordered && own.length <= 2 && (size > body * LARGER || (bold && size >= body)) && /\p{Lu}/u.test(text);
        const mark = numbered ? null : list;
        const short = text.length < 160 && own.length <= 3 && !/[.,;]$/.test(text);
        const heading = !mark && short && /\p{L}/u.test(text) && (size > body * LARGER || (bold && size >= body * 0.98 && own.length <= 2 && text.length < 90)) ? 1 : 0;
        return { kind: 'paragraph', box, runs, lines: own, align, heading, list: mark, size };
    });
};

const arrange = (items: Item[], body: number, depth = 0): LayoutBand[] => {
    if (items.length === 0) return [];
    const region = union(items.map(({ box }) => box));
    const gutter = depth < 3 ? findGutter(items, region) : null;

    const stack = (list: Item[], column: Box): LayoutBlock[] => {
        const ordered = [...list].sort((a, b) => a.box.top - b.box.top);
        const blocks: LayoutBlock[] = [];
        let lines: TextLine[] = [];
        const flush = () => {
            if (lines.length > 0) blocks.push(...buildParagraphs(lines.sort((a, b) => a.baseline - b.baseline || a.left - b.left), column, body));
            lines = [];
        };
        for (const item of ordered) {
            if (item.line) {
                lines.push(item.line);
            } else {
                flush();
                blocks.push(item.block!);
            }
        }
        flush();
        return blocks;
    };

    if (gutter === null) return [{ columns: [stack(items, region)] }];

    // Items that cross the gutter cut the page into bands; between them, left comes before right.
    const crossing = items.filter(({ box }) => box.left < gutter - 1 && box.right > gutter + 1).sort((a, b) => a.box.top - b.box.top);
    const bands: LayoutBand[] = [];
    let rest = items.filter((item) => !crossing.includes(item));
    const emit = (part: Item[]) => {
        const left = part.filter(({ box }) => box.right <= gutter + 1);
        const right = part.filter((item) => !left.includes(item));
        if (left.length === 0 || right.length === 0) {
            if (part.length > 0) bands.push({ columns: [stack(part, region)] });
            return;
        }
        const columns = [left, right].flatMap((side) => {
            const inner = arrange(side, body, depth + 1);
            return inner.length === 1 ? inner[0].columns : [inner.flatMap((band) => band.columns.flat())];
        });
        bands.push({ columns });
    };
    let wide: Item[] = [];
    const flushWide = () => {
        if (wide.length > 0) bands.push({ columns: [stack(wide, region)] });
        wide = [];
    };
    for (const item of crossing) {
        const above = rest.filter(({ box }) => (box.top + box.bottom) / 2 < item.box.top);
        rest = rest.filter((other) => !above.includes(other));
        if (above.length > 0) {
            flushWide();
            emit(above);
        }
        wide.push(item);
    }
    flushWide();
    emit(rest);
    return bands;
};

// ---------------------------------------------------------------------------------------------

export const readPage = async (page: PdfjsPage, pageIndex: number): Promise<PageContent & { lines: TextLine[] }> => {
    const viewport = page.getViewport({ scale: 1 });
    const marks = await readMarks(page, viewport.transform);
    const { runs, rotated } = await readRuns(page, viewport.transform, marks);
    const visible = runs.filter((run) => run.right > 0 && run.left < viewport.width && run.bottom > 0 && run.top < viewport.height);
    const lines = buildLines(visible);
    const body = median(visible.flatMap((run) => Array<number>(Math.max(1, Math.min(60, run.text.length))).fill(run.style.size)), 11);

    const ruled = ruledTables(marks, lines).filter(({ table }, index, all) => !all.some((other, at) => at !== index && contains(other.table.box, table.box)
        && (other.table.box.right - other.table.box.left) * (other.table.box.bottom - other.table.box.top) > (table.box.right - table.box.left) * (table.box.bottom - table.box.top)));
    const taken = new Set(ruled.flatMap(({ used }) => [...used]));

    const figures = findFigures(marks, ruled.map(({ table }) => table), viewport.width, viewport.height)
        // A picture behind a lot of text is a background, not a figure.
        .filter((box) => lines.filter((line) => contains(box, line, 0)).reduce((sum, line) => sum + textOfRuns(line.runs).length, 0) < 400);
    const loose = lines.filter((line) => !taken.has(line) && !figures.some((box) => contains(box, line, 0)));

    const gutter = findGutter(loose.map((line) => ({ box: line, line })), union(loose.length > 0 ? loose : [{ left: 0, top: 0, right: 1, bottom: 1 }]));
    const sides = gutter === null ? [] : [loose.filter((line) => line.right <= gutter + 1), loose.filter((line) => line.left >= gutter - 1)];
    // Two columns of running text next to each other must not be read as one table.
    const separate = sides.some((side) => side.length >= 8 && side.filter((line) => textOfRuns(line.runs).length > 34).length > side.length * 0.45);
    const aligned = separate ? sides.flatMap(alignedTables) : alignedTables(loose);
    aligned.forEach(({ used }) => used.forEach((line) => taken.add(line)));

    const items: Item[] = [
        ...loose.filter((line) => !taken.has(line)).map((line) => ({ box: line, line })),
        ...[...ruled, ...aligned].map(({ table }) => ({ box: table.box, block: table })),
        ...figures.map((box) => ({ box, block: { kind: 'figure', box } as FigureBlock })),
    ];
    // A scanned page has no text; it goes along as one picture.
    if (items.length === 0 && (marks.images.length > 0 || marks.drawings.length > 0)) {
        const box = { left: 0, top: 0, right: viewport.width, bottom: viewport.height };
        items.push({ box, block: { kind: 'figure', box } });
    }
    const bands = arrange(items, body);
    const fillBehind = (box: Box) => {
        const hit = marks.fills.filter((fill) => contains(fill, box, 0) && fill.right - fill.left > (box.right - box.left) * 0.6).pop();
        return hit && !/^#f[c-f]f[c-f]f[c-f]$/i.test(hit.color) ? hit : undefined;
    };
    for (const block of bands.flatMap((band) => band.columns.flat())) {
        if (block.kind === 'paragraph') {
            const behind = fillBehind(block.box);
            if (behind) { block.fill = behind.color; block.fillBox = { left: behind.left, top: behind.top, right: behind.right, bottom: behind.bottom }; }
        }
        if (block.kind === 'table') for (const cell of block.rows.flat()) if (cell) cell.fill = fillBehind(cell.runs.length > 0 ? union(cell.runs) : cell.box)?.color;
    }
    return {
        pageIndex, width: viewport.width, height: viewport.height, bands, header: [], footer: [], rotated,
        characters: visible.reduce((sum, run) => sum + run.text.length, 0), lines,
    };
};

/** A line with nothing but the page number, such as "7", "- 7 -" or "Page 7 of 12". */
export const PAGE_NUMBER_LINE = /^(?:page\s*)?[-–]?\s*(\d{1,4})\s*[-–]?(?:\s*(?:of|\/)\s*\d{1,4})?$/i;

const signature = (block: ParagraphBlock): string => textOfRuns(block.runs).replace(/\d+/g, '#').toLowerCase();

/** The paragraphs of the text at the top and bottom edge of a page, where headers and footers stand. */
export const edgeParagraphs = (page: PageContent): ParagraphBlock[] => blocksOf(page)
    .filter((block): block is ParagraphBlock => block.kind === 'paragraph' && (block.box.bottom < page.height * 0.1 || block.box.top > page.height * 0.9));

/** Text that returns at the same height on most pages is a running header or footer. */
const liftRunningText = (pages: PageContent[]) => {
    const seen = new Map<string, Set<number>>();
    const candidates = pages.map(edgeParagraphs);
    const keyOf = (page: PageContent, block: ParagraphBlock) => `${signature(block)}|${block.box.top < page.height / 2 ? 'top' : 'bottom'}`;
    candidates.forEach((blocks, index) => blocks.forEach((block) => {
        const key = keyOf(pages[index], block);
        seen.set(key, (seen.get(key) ?? new Set()).add(index));
    }));
    candidates.forEach((blocks, index) => {
        const page = pages[index];
        for (const block of blocks) {
            if (!PAGE_NUMBER_LINE.test(textOfRuns(block.runs)) && seen.get(keyOf(page, block))!.size < Math.max(3, pages.length * 0.4)) continue;
            page.bands.forEach((band) => { band.columns = band.columns.map((column) => column.filter((other) => other !== block)); });
            (block.box.top < page.height / 2 ? page.header : page.footer).push({ ...block, heading: 0 });
        }
        page.bands = page.bands.filter((band) => band.columns.some((column) => column.length > 0));
    });
};

/** Larger type is a higher heading; bold text in body size comes last. */
export const rankHeadings = (blocks: LayoutBlock[]) => {
    const headings = blocks.filter((block): block is ParagraphBlock => block.kind === 'paragraph' && block.heading > 0);
    const sizes = [...new Set(headings.map((block) => Math.round(block.size)))].sort((a, b) => b - a);
    for (const block of headings) block.heading = Math.min(4, sizes.indexOf(Math.round(block.size)) + 1);
};

export const readLayout = async (doc: PdfjsDocument, pageIndices: number[], onPage?: (done: number) => void): Promise<PageContent[]> => {
    const pages: PageContent[] = [];
    for (let index = 0; index < pageIndices.length; index += 1) {
        onPage?.(index);
        const page = await doc.getPage(pageIndices[index] + 1);
        pages.push(await readPage(page, pageIndices[index]));
        page.cleanup();
    }
    liftRunningText(pages);
    rankHeadings(pages.flatMap(blocksOf));
    return pages;
};

/** The runs of a list item without its bullet or number. */
export const withoutMarker = (block: ParagraphBlock): TextRun[] => {
    if (!block.list) return block.runs;
    let rest = block.list.marker.length;
    return block.runs.flatMap((run) => {
        if (rest <= 0) return [run];
        const text = run.text.trimStart();
        const cut = Math.min(rest, text.length);
        rest -= cut;
        const left = text.slice(cut).trimStart();
        return left ? [{ ...run, text: left }] : [];
    });
};

export const blocksOf = (page: PageContent): LayoutBlock[] => page.bands.flatMap((band) => band.columns.flat());

