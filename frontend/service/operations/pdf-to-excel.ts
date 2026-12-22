import { dateOrder, parseDate, parseNumber } from '@/lib/cellValues';
import { openPdfjs } from '@/lib/pdfjs';
import { blocksOf, dropEmptyColumns, readLayout, textOfRuns } from '@/lib/pdfLayout';
import { writeXlsx, type Sheet, type SheetCell } from '@/lib/xlsx';
import { throwIfAborted } from '@/service/processing';
import type { TableBlock } from '@/types/pdfLayout';
import type { Operation } from '@/types/operation';

import { baseNameOf, eachFile, pagesFromRange, readBytes } from './shared';

export interface PdfToExcelOptions {
    ranges: string;
    /** `tables`: one sheet per table, joined across pages. `pages`: one sheet per page with all text. */
    layout: 'tables' | 'pages';
    /** Turn printed numbers and dates into values Excel can calculate with. */
    numbers: boolean;
}

export const DEFAULT_PDF_TO_EXCEL_OPTIONS: PdfToExcelOptions = { ranges: '', layout: 'tables', numbers: true };

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface OpenTable {
    title: string;
    columns: number[];
    rows: TableBlock['rows'];
    ruled: boolean;
    page: number;
}

const sheetRows = ({ rows, ruled }: OpenTable, numbers: boolean): Sheet['rows'] => {
    const orders = rows[0].map((_, column) => dateOrder(rows.map((row) => row[column]?.text ?? '')));
    return rows.map((row) => row.map((cell, column): SheetCell | null => {
        if (!cell) return null;
        const parsed = numbers ? parseNumber(cell.text) ?? parseDate(cell.text, orders[column]) : null;
        return {
            value: parsed?.value ?? cell.text, format: parsed?.format, align: parsed ? undefined : cell.align, border: ruled,
            bold: cell.runs.length > 0 && cell.runs.every((run) => run.style.bold), columnSpan: cell.columnSpan, rowSpan: cell.rowSpan,
        };
    }));
};

const rowText = (row: TableBlock['rows'][number]): string => row.map((cell) => cell?.text ?? '').join('|').toLowerCase();

/** A table that goes on over a page break has the same column edges; its repeated heading is dropped. */
const continues = (last: OpenTable | undefined, table: TableBlock, page: number): boolean => Boolean(
    last && page - last.page <= 1 && last.columns.length === table.columns.length
    && last.columns.every((edge, index) => Math.abs(edge - table.columns[index]) < 14),
);

export const run: Operation<PdfToExcelOptions> = async (files, options, context) => {
    let tableCount = 0;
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
                            tables.push({ title: title.length <= 40 ? title : '', columns: [...block.columns], rows: [...block.rows], ruled: block.ruled, page: page.pageIndex });
                        }
                        first = false;
                        title = '';
                    }
                }
                tables.forEach((table, index) => {
                    dropEmptyColumns(table.columns, table.rows, 12);
                    sheets.push({ name: table.title || `Table ${index + 1}`, rows: sheetRows(table, options.numbers) });
                });
                tableCount += tables.length;
            }
            if (sheets.length === 0) {
                for (const page of pages) {
                    const rows: Sheet['rows'] = [];
                    for (const block of blocksOf(page)) {
                        if (block.kind === 'paragraph') rows.push([{ value: textOfRuns(block.runs), bold: block.heading > 0 }]);
                        if (block.kind === 'table') {
                            rows.push(...sheetRows({ title: '', columns: block.columns, rows: block.rows, ruled: block.ruled, page: 0 }, options.numbers), []);
                            tableCount += 1;
                        }
                    }
                    if (rows.length > 0) sheets.push({ name: `Page ${page.pageIndex + 1}`, rows });
                }
            }
            return { filename: `${baseNameOf(file.name)}.xlsx`, mimeType: XLSX_MIME, bytes: await writeXlsx(sheets) };
        } finally {
            await doc.destroy();
        }
    });
    return {
        ...result,
        warnings: tableCount === 0 ? [...result.warnings, 'No tables were found, so the text went into the sheets line by line.'] : result.warnings,
        facts: [{ label: 'Tables found', value: String(tableCount) }],
    };
};
