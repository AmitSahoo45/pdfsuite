import {
    AlignmentType, BorderStyle, Column, ColumnBreak, Document, Footer, Header, HeadingLevel, ImageRun, LineRuleType, Packer, PageNumber, Paragraph, SectionType, ShadingType,
    Table, TableCell as WordCell, TableLayoutType, TableRow, TextRun as WordRun, VerticalAlign, WidthType, type FileChild, type ISectionOptions,
} from 'docx';

import { encodeCanvas, releaseCanvas, type AnyCanvas } from '@/lib/canvas';
import { officeFont } from '@/lib/fontNames';
import { cropFigures } from '@/lib/pdfFigures';
import { openPdfjs } from '@/lib/pdfjs';
import { blocksOf, joinRuns, readLayout, textOfRuns, withoutMarker } from '@/lib/pdfLayout';
import { readRunningText, shareRunningText, type RunningLine, type SectionLines, type Span } from '@/lib/runningText';
import { throwIfAborted } from '@/service/processing';
import type { Box, FigureBlock, LayoutBlock, PageContent, ParagraphBlock, TableBlock, TextRun } from '@/types/pdfLayout';
import type { Operation } from '@/types/operation';

import { baseNameOf, eachFile, pagesFromRange, readBytes } from './shared';
import { type PdfToWordOptions } from './options';

export { DEFAULT_PDF_TO_WORD_OPTIONS, type PdfToWordOptions } from './options';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const twips = (points: number): number => Math.round(points * 20);
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const ALIGN = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED };
const LEVELS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];

/** White text needs the dark box it stood on; without one it turns black. */
const textColor = (color: string, fill?: string): string | undefined => {
    if (color === '#000000') return undefined;
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
    return !fill && (red * 0.3) + (green * 0.59) + (blue * 0.11) > 200 ? undefined : color.slice(1);
};

/** `numbers` says where the page number stands in the joined text. */
const wordRuns = (runs: TextRun[], fill?: string, numbers: Span[] = []): WordRun[] => {
    const main = Math.max(...runs.map((run) => run.style.size));
    const pieces = joinRuns(runs).map(({ text, run }, index) => {
        const neighbour = runs[index - 1] ?? runs[index + 1];
        const offset = neighbour ? Math.abs(run.baseline - neighbour.baseline) : 0;
        const small = run.style.size < main * 0.8 && offset > 0.8 && offset < main * 0.6;
        return { text, run, rise: small ? (run.baseline < neighbour.baseline ? 'super' as const : 'sub' as const) : null };
    });
    let end = 0;
    return pieces.map(({ text, run, rise }) => {
        const begin = end;
        end += text.length;
        // Word fills in the number. When its digits are spread over several runs, the first one gets it.
        const children: string[] = [];
        let from = begin;
        for (const [first, last] of numbers.filter((number) => number[0] < end && number[1] > begin)) {
            children.push(text.slice(from - begin, Math.max(0, first - begin)), ...(first >= begin ? [PageNumber.CURRENT] : []));
            from = Math.min(last, end);
        }
        return new WordRun({
            ...(children.length === 0 ? { text } : { children: [...children, text.slice(from - begin)] }),
            font: officeFont(run.style.font, run.style.mono),
            size: Math.max(2, Math.round((rise ? main : run.style.size) * 2)),
            bold: run.style.bold || undefined,
            italics: run.style.italic || undefined,
            color: textColor(run.style.color, fill),
            superScript: rise === 'super' || undefined,
            subScript: rise === 'sub' || undefined,
            rightToLeft: RTL.test(text) || undefined,
        });
    });
};

const pitchOf = (block: ParagraphBlock): number => {
    const rows = [...new Set(block.lines.map((line) => Math.round(line.baseline * 10) / 10))];
    return rows.length > 1 ? (rows[rows.length - 1] - rows[0]) / (rows.length - 1) : block.size * 1.2;
};

const wordParagraph = (block: ParagraphBlock, column: Box, above: number | null, pageBreakBefore: boolean, numbers?: Span[]): Paragraph => {
    const pitch = pitchOf(block);
    const rtl = RTL.test(textOfRuns(block.runs));
    const indent = Math.max(0, block.box.left - column.left);
    const [first, second] = block.lines;
    const hanging = block.list && second ? Math.max(0, second.left - first.left) : 0;
    const firstLine = !block.list && second && block.align !== 'center' && first.left - second.left > 3 ? first.left - second.left : 0;
    return new Paragraph({
        children: wordRuns(block.list && !block.list.ordered ? withoutMarker(block) : block.runs, block.fill, numbers),
        shading: block.fill ? { type: ShadingType.CLEAR, fill: block.fill.slice(1), color: 'auto' } : undefined,
        heading: block.heading ? LEVELS[block.heading - 1] : undefined,
        // A right-to-left paragraph starts at the right, which Word calls "start".
        alignment: rtl && block.align === 'right' ? AlignmentType.START : ALIGN[block.align],
        bidirectional: rtl || undefined,
        bullet: block.list && !block.list.ordered ? { level: block.list.level } : undefined,
        spacing: {
            before: above === null ? 0 : twips(Math.min(60, Math.max(0, block.box.top - above) * 0.85)),
            after: 0,
            line: twips(Math.max(block.size * 1.08, pitch)),
            lineRule: LineRuleType.EXACT,
        },
        indent: block.align === 'center' || rtl || (block.list && !block.list.ordered) ? undefined
            : { left: twips(indent + (hanging || 0)), hanging: hanging ? twips(hanging) : undefined, firstLine: firstLine ? twips(firstLine) : undefined },
        pageBreakBefore,
    });
};

const LINE = { style: BorderStyle.SINGLE, size: 4, color: 'A6A6A6' };
const NONE = { style: BorderStyle.NONE, size: 0, color: 'auto' };

const wordTable = (block: TableBlock, column: Box): Table => {
    const border = block.ruled ? LINE : NONE;
    const borders = { top: border, bottom: border, left: border, right: border };
    const widths = block.columns.slice(1).map((edge, index) => twips(edge - block.columns[index]));
    return new Table({
        columnWidths: widths,
        width: { size: widths.reduce((sum, width) => sum + width, 0), type: WidthType.DXA },
        indent: { size: twips(Math.max(0, block.box.left - column.left)), type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        rows: block.rows.map((row) => new TableRow({
            cantSplit: true,
            children: row.flatMap((cell) => {
                if (!cell) return [];
                const lines: TextRun[][] = [];
                for (const run of cell.runs) {
                    const line = lines[lines.length - 1];
                    const last = line?.[line.length - 1];
                    const fresh = last && Math.abs(run.baseline - last.baseline) > run.style.size * 0.5 && last.right < cell.box.right - ((cell.box.right - cell.box.left) * 0.3);
                    if (line && !fresh) line.push(run);
                    else lines.push([run]);
                }
                return [new WordCell({
                    columnSpan: cell.columnSpan, rowSpan: cell.rowSpan, borders, shading: cell.fill ? { type: ShadingType.CLEAR, fill: cell.fill.slice(1), color: 'auto' } : undefined, verticalAlign: VerticalAlign.CENTER,
                    margins: { left: 60, right: 60, top: 20, bottom: 20 },
                    children: (lines.length > 0 ? lines : [[]]).map((runs) => new Paragraph({ alignment: ALIGN[cell.align], children: runs.length > 0 ? wordRuns(runs, cell.fill) : [] })),
                })];
            }),
        // A row covered completely by cells from above still needs one cell in Word.
        })).filter((_, index) => block.rows[index].some(Boolean)),
    });
};

const wordFigure = async (figure: FigureBlock, canvas: AnyCanvas, column: Box, above: number | null, pageBreakBefore: boolean): Promise<Paragraph> => {
    const png = await encodeCanvas(canvas, 'image/png');
    // Photos are many times smaller as JPEG; charts and logos stay sharp as PNG.
    const large = png.length > 400_000;
    const data = large ? await encodeCanvas(canvas, 'image/jpeg', 0.88) : png;
    releaseCanvas(canvas);
    const width = Math.min(column.right - column.left, figure.box.right - figure.box.left);
    const scale = width / (figure.box.right - figure.box.left);
    return new Paragraph({
        pageBreakBefore,
        spacing: { before: above === null ? 0 : twips(Math.min(60, Math.max(0, figure.box.top - above))) },
        indent: { left: twips(Math.max(0, figure.box.left - column.left)) },
        children: [new ImageRun({
            type: large ? 'jpg' : 'png', data,
            transformation: { width: Math.round((width * 96) / 72), height: Math.round(((figure.box.bottom - figure.box.top) * scale * 96) / 72) },
        })],
    });
};

const areaOf = (blocks: LayoutBlock[]): Box => ({
    left: Math.min(...blocks.map((block) => block.box.left)), right: Math.max(...blocks.map((block) => block.box.right)),
    top: Math.min(...blocks.map((block) => block.box.top)), bottom: Math.max(...blocks.map((block) => block.box.bottom)),
});

export const buildWord = async (pages: PageContent[], options: PdfToWordOptions, figuresOf: (page: PageContent) => Promise<Map<FigureBlock, AnyCanvas>>, title: string): Promise<Uint8Array> => {
    const sections: { properties: ISectionOptions['properties']; key: string; children: FileChild[]; lines: SectionLines }[] = [];
    const flow = options.layout === 'flow' ? shareRunningText(pages) : null;
    const running = flow ? [] : readRunningText(pages);
    /** The number Word gives the page by counting on. */
    let counted = 0;
    // One set of margins for the whole document keeps consecutive pages in one section.
    const filled = pages.filter((page) => blocksOf(page).length > 0);
    const areas = filled.map((page) => areaOf(blocksOf(page)));
    const margin = (values: number[], limit: number) => Math.max(14, Math.min(limit, ...values.filter(Number.isFinite)));

    for (const [index, page] of pages.entries()) {
        const same = filled.map((other, index) => ({ other, area: areas[index] })).filter(({ other }) => Math.abs(other.width - page.width) < 2 && Math.abs(other.height - page.height) < 2);
        const left = margin(same.map(({ area }) => area.left), 90);
        const right = margin(same.map(({ other, area }) => other.width - area.right), 90);
        const top = margin(same.map(({ area }) => area.top), 90);
        const bottom = margin(same.map(({ other, area }) => other.height - area.bottom - 24), 30);
        const figures = options.images ? await figuresOf(page) : new Map<FigureBlock, AnyCanvas>();
        let above: number | null = null;
        let firstOnPage = true;
        const { lines, number } = running[index] ?? { lines: [], number: 0 };
        counted += 1;
        const recount = lines.some((line) => line.numbers.length > 0) && number !== counted;
        if (recount) counted = number;

        const bands = flow ? [{ columns: [flow.blocks[index]] }] : page.bands;
        for (const band of bands.length > 0 ? bands : [{ columns: [[]] }]) {
            const columns = band.columns.filter((blocks) => blocks.length > 0);
            const count = Math.max(1, columns.length);
            const boxes = columns.map(areaOf);
            // A section has one header and one footer, so a page with other ones starts a new section.
            const key = [Math.round(page.width), Math.round(page.height), count, ...(count > 1 ? boxes.map((box) => Math.round(box.left / 12)) : []), ...lines.map((line) => line.key)].join('|');
            let section = sections[sections.length - 1];
            const fresh = !section || section.key !== key || count > 1 || (recount && firstOnPage);
            if (fresh) {
                const start = !flow ? (recount && firstOnPage ? number : undefined) : !section && flow.start !== 1 ? flow.start : undefined;
                section = {
                    key, children: [],
                    // Only the first page of the file can lack the header of the others.
                    lines: flow ? { ...flow.lines, first: section ? undefined : flow.lines.first } : { main: lines },
                    properties: {
                        type: firstOnPage && !flow ? SectionType.NEXT_PAGE : SectionType.CONTINUOUS,
                        titlePage: !section && flow?.lines.first ? true : undefined,
                        page: {
                            pageNumbers: start === undefined ? undefined : { start },
                            size: { width: twips(page.width), height: twips(page.height) },
                            margin: { left: twips(left), right: twips(right), top: twips(top), bottom: twips(bottom), header: twips(Math.min(top, 24)), footer: twips(Math.min(bottom, 24)) },
                        },
                        column: count > 1 ? {
                            count, equalWidth: false, space: twips(12),
                            children: boxes.map((box, index) => new Column({
                                width: twips(Math.min((boxes[index + 1]?.left ?? page.width - 14) - box.left - 4, (box.right - box.left) * 1.02)),
                                space: index < boxes.length - 1 ? twips(Math.max(4, boxes[index + 1].left - box.left - Math.min(boxes[index + 1].left - box.left - 4, (box.right - box.left) * 1.02))) : 0,
                            })),
                        } : undefined,
                    },
                };
                sections.push(section);
            }
            let pageBreak = !fresh && firstOnPage && !flow;
            for (let columnIndex = 0; columnIndex < columns.length; columnIndex += 1) {
                const column = count > 1 ? boxes[columnIndex] : { left, right: page.width - right, top, bottom: page.height };
                if (columnIndex > 0) above = null;
                if (columnIndex > 0) section.children.push(new Paragraph({ children: [new ColumnBreak()], spacing: { line: 20, lineRule: LineRuleType.EXACT } }));
                for (const block of columns[columnIndex]) {
                    if (block.kind === 'paragraph') {
                        section.children.push(wordParagraph(block, column, above, pageBreak));
                    } else if (block.kind === 'table') {
                        // Word joins neighbouring tables and cannot break a page before one, so a thin line comes first.
                        const space = above === null ? 1 : Math.max(1, Math.min(40, block.box.top - above));
                        section.children.push(new Paragraph({ children: [], pageBreakBefore: pageBreak, spacing: { before: 0, after: 0, line: twips(space), lineRule: LineRuleType.EXACT } }), wordTable(block, column));
                    } else if (figures.has(block)) {
                        section.children.push(await wordFigure(block, figures.get(block)!, column, above, pageBreak));
                    }
                    above = block.box.bottom;
                    // A picture that is left out hands the page break on.
                    pageBreak &&= block.kind === 'figure' && !figures.has(block);
                }
            }
            // An empty page still counts, and still shows its header.
            if (pageBreak || section.children.length === 0) section.children.push(new Paragraph({ children: [], pageBreakBefore: pageBreak }));
            firstOnPage = false;
        }
    }

    const paragraphs = (lines: RunningLine[]) => {
        // Without a header of its own, a section would show the one of the section before.
        if (lines.length === 0) return [new Paragraph({ children: [], spacing: { line: 20, lineRule: LineRuleType.EXACT } })];
        return lines.map(({ block, width, numbers }) => wordParagraph(
            { ...block, align: Math.abs(block.box.left + block.box.right - width) < 20 ? 'center' : block.align },
            { left: 0, right: width, top: 0, bottom: block.box.bottom }, null, false, numbers,
        ));
    };
    const partsOf = <T,>(area: 'header' | 'footer', { main, even, first }: SectionLines, make: (children: Paragraph[]) => T) => {
        if (!sections.some(({ lines }) => Object.values(lines).flat().some((line) => line?.area === area))) return undefined;
        const part = (lines?: RunningLine[]) => lines && make(paragraphs(lines.filter((line) => line.area === area)));
        return { default: part(main), even: part(even), first: part(first) };
    };
    const document = new Document({
        title, creator: 'PDFSuite',
        evenAndOddHeaderAndFooters: Boolean(flow?.lines.even),
        styles: {
            default: {
                document: { run: { font: 'Arial', size: 22 }, paragraph: { spacing: { after: 0 } } },
                ...Object.fromEntries([1, 2, 3, 4].map((level) => [`heading${level}`, { run: { color: '000000' }, paragraph: { spacing: { before: 0, after: 0 } } }])),
            },
        },
        sections: sections.map(({ properties, children, lines }) => ({
            properties, children,
            headers: partsOf('header', lines, (content) => new Header({ children: content })),
            footers: partsOf('footer', lines, (content) => new Footer({ children: content })),
        })),
    });
    return new Uint8Array(await (await Packer.toBlob(document)).arrayBuffer());
};

export const run: Operation<PdfToWordOptions> = async (files, options, context) => {
    let turned = 0;
    const result = await eachFile(files, context, 'Reading', async (file, _index, report) => {
        const doc = await openPdfjs(await readBytes(file));
        try {
            const chosen = pagesFromRange(options.ranges, doc.numPages);
            const pages = await readLayout(doc, chosen, (done) => {
                throwIfAborted(context.signal);
                report((done / chosen.length) * 0.7, `Reading page ${done + 1} of ${chosen.length}`);
            });
            if (pages.every((page) => page.characters === 0)) throw new Error(`${file.name} is a scan without text. Run OCR on it first, then convert it.`);
            turned += pages.reduce((sum, page) => sum + page.rotated.length, 0);
            const bytes = await buildWord(pages, options, (page) => {
                throwIfAborted(context.signal);
                report(0.7 + ((pages.indexOf(page) / pages.length) * 0.25), `Writing page ${page.pageIndex + 1}`);
                return cropFigures(doc, page);
            }, baseNameOf(file.name));
            return { filename: `${baseNameOf(file.name)}.docx`, mimeType: DOCX_MIME, bytes };
        } finally {
            await doc.destroy();
        }
    });
    return turned > 0 ? { ...result, warnings: [...result.warnings, 'Text printed at an angle was left out of the Word file.'] } : result;
};
