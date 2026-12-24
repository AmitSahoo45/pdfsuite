import { dateOrder, decimalSign, hasDecimalCommas, parseDate, parseNumber, provenSign, type DateOrder, type DecimalSign } from '@/lib/cellValues';
import { openPdfjs } from '@/lib/pdfjs';
import { blocksOf, dropEmptyColumns, readLayout, textOfRuns } from '@/lib/pdfLayout';
import { writeXlsx, type Sheet, type SheetCell } from '@/lib/xlsx';
import { throwIfAborted } from '@/service/processing';
import type { LayoutBlock, TableBlock, TableCell } from '@/types/pdfLayout';
import type { Operation } from '@/types/operation';

import { baseNameOf, eachFile, pagesFromRange, readBytes } from './shared';
import { type PdfToExcelOptions } from './options';

export { DEFAULT_PDF_TO_EXCEL_OPTIONS, type PdfToExcelOptions } from './options';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface OpenTable {
    title: string;
    columns: number[];
    rows: TableBlock['rows'];
    ruled: boolean;
    page: number;
    /** The rows on all pages of this table. They show together how to read a column. */
    whole: TableBlock['rows'];
}

/** The text of a cell when it can be one number. */
const numberIn = ({ runs, text }: TableCell): string | null => {
    // "11,66,80, 196.20" has a space or the end of a line behind its comma. "12, 14" is a list.
    const joined = text.replace(/([.,]) (?=\d)/g, '$1');
    if (joined !== text && /^[^ ]*[.,][^ ]*[.,][^ ]*$/.test(joined)) return joined;
    // Digits on two lines are two numbers, not one with a space in it.
    const [first, ...others] = runs.filter((run) => /\d/.test(run.text));
    return others.every((run) => Math.abs(run.baseline - first.baseline) < run.style.size * 0.5) ? text : null;
};

const textsOf = (rows: TableBlock['rows']): string[] => rows.flatMap((row) => row.map((cell) => cell?.text ?? ''));

/** How to read the numbers and dates of a table: the sign that all of it proves, and what each column shows. */
interface Reading {
    others: DecimalSign;
    columns: { order: DateOrder; sign: DecimalSign }[];
}

const readingOf = (whole: OpenTable['whole']): Reading => {
    const all = textsOf(whole);
    const commas = hasDecimalCommas(all);
    return {
        others: provenSign(all),
        columns: whole[0].map((_, column) => {
            const texts = whole.map((row) => row[column]?.text ?? '');
            return { order: dateOrder(texts), sign: decimalSign(texts, commas) };
        }),
    };
};

/**
 * `fileSign` is the decimal sign that all tables of the file prove. `unclear` collects numbers that stay as text
 * because their dot can mean two things.
 */
const sheetRows = ({ rows, ruled }: OpenTable, { others, columns }: Reading, numbers: boolean, fileSign: DecimalSign, unclear: string[]): Sheet['rows'] =>
    rows.map((row) => row.map((cell, column): SheetCell | null => {
        if (!cell) return null;
        const { order, sign } = columns[column];
        const printed = numbers ? numberIn(cell) : null;
        const parsed = (printed ? parseNumber(printed, sign, others ?? fileSign) : null) ?? (numbers ? parseDate(cell.text, order) : null);
        if (printed && !parsed && parseNumber(printed, '.')) unclear.push(cell.text);
        return {
            value: parsed?.value ?? cell.text, format: parsed?.format, align: parsed ? undefined : cell.align, border: ruled,
            bold: cell.runs.length > 0 && cell.runs.every((run) => run.style.bold), columnSpan: cell.columnSpan, rowSpan: cell.rowSpan,
        };
    }));

const rowText = (row: TableBlock['rows'][number]): string => row.map((cell) => cell?.text ?? '').join('|').toLowerCase();

/** A table that goes on over a page break has the same column edges; its repeated heading is dropped. */
const continues = (last: OpenTable | undefined, table: TableBlock, page: number): boolean => Boolean(
    last && page - last.page <= 1 && last.columns.length === table.columns.length
    && last.columns.every((edge, index) => Math.abs(edge - table.columns[index]) < 14),
);

export const run: Operation<PdfToExcelOptions> = async (files, options, context) => {
    let tableCount = 0;
    const unclear: string[] = [];
    const result = await eachFile(files, context, 'Reading', async (file, _index, report) => {
        const doc = await openPdfjs(await readBytes(file));
        try {
            const chosen = pagesFromRange(options.ranges, doc.numPages);
            const pages = await readLayout(doc, chosen, (done) => {
                throwIfAborted(context.signal);
                report((done / chosen.length) * 0.9, `Reading page ${done + 1} of ${chosen.length}`);
            });
            if (pages.every((page) => page.characters === 0)) throw new Error(`${file.name} is a scan without text. Run OCR on it first, then convert it.`);

            const sheets: Sheet[] = [];
            const fileSign = provenSign(pages.flatMap((page) => blocksOf(page).flatMap((block) => (block.kind === 'table' ? textsOf(block.rows) : []))));
            if (options.layout === 'tables') {
                const tables: OpenTable[] = [];
                for (const page of pages) {
                    let title = '';
                    let first = true;
                    for (const block of blocksOf(page)) {
                        if (block.kind === 'paragraph') title = textOfRuns(block.runs);
                        if (block.kind !== 'table') continue;
                        const last = tables[tables.length - 1];
                        if (first && continues(last, block, page.pageIndex)) {
                            const repeated = rowText(block.rows[0]) === rowText(last.rows[0]);
                            last.rows.push(...(repeated ? block.rows.slice(1) : block.rows));
                            last.page = page.pageIndex;
                        } else {
                            const rows = [...block.rows];
                            tables.push({ title: title.length <= 40 ? title : '', columns: [...block.columns], rows, ruled: block.ruled, page: page.pageIndex, whole: rows });
                        }
                        first = false;
                        title = '';
                    }
                }
                tables.forEach((table, index) => {
                    dropEmptyColumns(table.columns, table.rows, 12);
                    sheets.push({ name: table.title || `Table ${index + 1}`, rows: sheetRows(table, readingOf(table.whole), options.numbers, fileSign, unclear) });
                });
                tableCount += tables.length;
            }
            if (sheets.length === 0) {
                const tables = new Map<LayoutBlock, OpenTable>();
                let last: OpenTable | undefined;
                for (const page of pages) {
                    blocksOf(page).filter((block) => block.kind === 'table').forEach((block, index) => {
                        const whole = index === 0 && last && continues(last, block, page.pageIndex) ? last.whole : [];
                        whole.push(...block.rows);
                        last = { title: '', columns: block.columns, rows: block.rows, ruled: block.ruled, page: page.pageIndex, whole };
                        tables.set(block, last);
                    });
                }
                // Once for all pages of a table. For each page again, a long table would take minutes.
                const readings = new Map([...new Set([...tables.values()].map(({ whole }) => whole))].map((whole) => [whole, readingOf(whole)]));
                for (const page of pages) {
                    const rows: Sheet['rows'] = [];
                    for (const block of blocksOf(page)) {
                        if (block.kind === 'paragraph') rows.push([{ value: textOfRuns(block.runs), bold: block.heading > 0 }]);
                        const table = tables.get(block);
                        if (table) rows.push(...sheetRows(table, readings.get(table.whole)!, options.numbers, fileSign, unclear), []);
                    }
                    if (rows.length > 0) sheets.push({ name: `Page ${page.pageIndex + 1}`, rows });
                }
                tableCount += tables.size;
            }
            return { filename: `${baseNameOf(file.name)}.xlsx`, mimeType: XLSX_MIME, bytes: await writeXlsx(sheets) };
        } finally {
            await doc.destroy();
        }
    });
    const warnings = [...result.warnings];
    if (tableCount === 0) warnings.push('No tables were found, so the text went into the sheets line by line.');
    if (unclear.length > 0) warnings.push(`${unclear.length === 1 ? `The number ${unclear[0]} stays` : `${unclear.length} numbers such as ${unclear[0]} stay`} as text, because the tables do not show whether the dot marks thousands or decimals. Check the PDF, then type the value in Excel.`);
    return {
        ...result,
        warnings,
        facts: [{ label: 'Tables found', value: String(tableCount) }],
    };
};
