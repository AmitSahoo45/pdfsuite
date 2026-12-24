import JSZip from 'jszip';
import { PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { constants, deflateSync } from 'zlib';

import { createCanvas, decodeImage, encodeCanvas, get2d, prepareCanvas } from '@/lib/canvas';
import { decimalSign, parseNumber, provenSign } from '@/lib/cellValues';
import * as compare from '@/service/operations/compare';
import * as excel from '@/service/operations/pdf-to-excel';
import * as images from '@/service/operations/pdf-to-jpg';
import * as pdfa from '@/service/operations/pdf-to-pdfa';
import * as word from '@/service/operations/pdf-to-word';

import { asFile, makePdf, noisyPhoto, only, quiet, textOf } from './helpers';

const unzip = async (bytes: Uint8Array, name: string): Promise<string> => {
    const file = (await JSZip.loadAsync(bytes)).file(name);
    if (!file) throw new Error(`${name} is missing`);
    return file.async('string');
};

describe('compare files with different page counts', () => {
    /** The same letter with extra pages that hold a drawing and no words. */
    const letter = async (extra: number) => {
        const doc = await PDFDocument.load(await makePdf(['Same words']));
        for (let page = 0; page < extra; page += 1) doc.addPage([400, 600]).drawRectangle({ x: 50, y: 50, width: 200, height: 200, color: rgb(0, 0, 0.6) });
        return asFile(await doc.save());
    };

    it('says which file has more pages', async () => {
        const more = await compare.run([await letter(0), await letter(1)], compare.DEFAULT_COMPARE_OPTIONS, quiet);
        expect(more.warnings).toEqual(['The new file has 1 more page than the old one.']);
        const fewer = await compare.run([await letter(2), await letter(0)], compare.DEFAULT_COMPARE_OPTIONS, quiet);
        expect(fewer.warnings).toEqual(['The old file has 2 more pages than the new one.']);
    });

    it('tells whether the look was compared', async () => {
        const looked = async (visual: boolean) => ((await compare.run([await letter(0), await letter(0)], { ...compare.DEFAULT_COMPARE_OPTIONS, visual }, quiet)).details as compare.CompareDetails).comparedLook;
        expect([await looked(true), await looked(false)]).toEqual([true, false]);
    });
});

describe('numbers in pdf to excel', () => {
    /** One ruled table on each page; the cells of every sheet as numbers or text. */
    const sheetsOf = async (tables: string[][][], options: Partial<excel.PdfToExcelOptions> = {}) => {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        for (const rows of tables) {
            const page = doc.addPage([595, 842]);
            rows.forEach((row, y) => row.forEach((text, x) => {
                page.drawRectangle({ x: 60 + (x * 120), y: 700 - (y * 30), width: 120, height: 30, borderWidth: 1, borderColor: rgb(0, 0, 0) });
                text.split('\n').forEach((line, at) => page.drawText(line, { x: 66 + (x * 120), y: 717 - (y * 30) - (at * 12), size: 10, font }));
            }));
        }
        const result = await excel.run([asFile(await doc.save())], { ...excel.DEFAULT_PDF_TO_EXCEL_OPTIONS, ...options }, quiet);
        const sheets = await Promise.all(tables.map(async (rows, index) => {
            const sheet = await unzip(only(result.outputs), `xl/worksheets/sheet${index + 1}.xml`);
            const cells = [...sheet.matchAll(/<c [^>]*>(?:<v>([^<]*)<\/v>|<is><t[^>]*>([^<]*)<\/t><\/is>)<\/c>/g)].map(([, value, text]) => (value === undefined ? text : Number(value)));
            return rows.map((row, y) => cells.slice(y * row.length, (y + 1) * row.length));
        }));
        return { sheets, warnings: result.warnings };
    };
    const cellsOf = async (rows: string[][]) => {
        const { sheets, warnings } = await sheetsOf([rows]);
        return { rows: sheets[0], warnings };
    };

    it('reads the decimal sign from the other numbers of a column', async () => {
        const { rows, warnings } = await cellsOf([['Menge', 'Preis', 'Weight'], ['12.500', '1.234', '1.234'], ['1.234.000', '0,50', '0.5']]);
        expect(rows).toEqual([['Menge', 'Preis', 'Weight'], [12500, 1234, 1.234], [1234000, 0.5, 0.5]]);
        expect(warnings).toEqual([]);
    });

    it('keeps numbers as text when nothing settles the decimal sign, and says so', async () => {
        const { rows, warnings } = await cellsOf([['Menge', 'Total'], ['12.500', '1,000'], ['1.234', '20'], ['7', '3']]);
        expect(rows).toEqual([['Menge', 'Total'], ['12.500', 1000], ['1.234', 20], [7, 3]]);
        expect(warnings).toEqual([expect.stringMatching(/^2 numbers such as 12\.500 stay as text/)]);
    });

    it('asks the other columns when a column does not show the decimal sign', async () => {
        const { rows, warnings } = await cellsOf([['Rate', 'Fuel', 'Total'], ['6.875%', '$3.459', '$1,970.80'], ['7.125%', '$3.599', '$41.51']]);
        expect(rows).toEqual([['Rate', 'Fuel', 'Total'], [0.06875, 3.459, 1970.8], [0.07125, 3.599, 41.51]]);
        expect(warnings).toEqual([]);
        expect((await cellsOf([['Menge', 'Preis'], ['12.500', '0,50'], ['1.234', '3,75']])).rows).toEqual([['Menge', 'Preis'], [12500, 0.5], [1234, 3.75]]);
    });

    it('asks the other tables of the file next', async () => {
        const { sheets, warnings } = await sheetsOf([[['Item', 'Weight'], ['Nut', '1.234'], ['Bolt', '2.345']], [['Item', 'Size', 'Price'], ['Nut', '4', '0.50'], ['Bolt', '5', '12.75']]]);
        expect(sheets[0]).toEqual([['Item', 'Weight'], ['Nut', 1.234], ['Bolt', 2.345]]);
        expect(warnings).toEqual([]);
    });

    it('keeps numbers as text when the other columns disagree', async () => {
        const { rows, warnings } = await cellsOf([['Code', 'Left', 'Right'], ['1.234', '0.50', '0,50'], ['2.345', '1.25', '1,25']]);
        expect(rows).toEqual([['Code', 'Left', 'Right'], ['1.234', 0.5, 0.5], ['2.345', 1.25, 1.25]]);
        expect(warnings).toEqual([expect.stringMatching(/^2 numbers such as 1\.234 stay as text, because the tables do not show/)]);
    });

    it('reads a column alike on every page when each page gets a sheet', async () => {
        const table = (...rows: string[][]) => [['Menge', 'Datum', 'Gewicht'], ...rows];
        const { sheets, warnings } = await sheetsOf([table(['12.500', '14/02/2026', '0.5'], ['1.234.000', '03/04/2026', '1.5']), table(['12.500', '03/04/2026', '2.5'], ['7.250', '05/06/2026', '3.5'])], { layout: 'pages' });
        const day = (month: number, date: number) => (Date.UTC(2026, month - 1, date) / 86_400_000) + 25_569;
        expect(sheets).toEqual([table(), table()].map(([heading], page) => [heading, ...(page === 0 ? [[12500, day(2, 14), 0.5], [1234000, day(4, 3), 1.5]] : [[12500, day(4, 3), 2.5], [7250, day(6, 5), 3.5]])]));
        expect(warnings).toEqual([]);
    });

    it('reads three decimals in front of a percent sign', async () => {
        const { rows, warnings } = await cellsOf([['Term', 'Rate'], ['30', '6.875%'], ['15', '6.125 %']]);
        expect(rows).toEqual([['Term', 'Rate'], [30, 0.06875], [15, 0.06125]]);
        expect(warnings).toEqual([]);
        expect(parseNumber('1.250 %', ',')?.value).toBeCloseTo(12.5);
    });

    it.each(['tables', 'pages'] as const)('keeps thousands next to a column with notes (%s)', async (layout) => {
        const { sheets, warnings } = await sheetsOf([
            [['Item', 'Note', '2024', '2023'], ['Revenue', '5,6', '12,500', '11,300'], ['Cost of sales', '7', '8,250', '7,900']],
            [['Item', 'Note', 'Price'], ['Chair', '3, 4', '$25,000'], ['Table', '12,13', '$1,250']],
        ], { layout });
        expect(sheets[0]).toEqual([['Item', 'Note', 2024, 2023], ['Revenue', 5.6, 12500, 11300], ['Cost of sales', 7, 8250, 7900]]);
        expect(sheets[1]).toEqual([['Item', 'Note', 'Price'], ['Chair', '3, 4', 25000], ['Table', 12.13, 1250]]);
        expect(warnings).toEqual([]);
    });

    it('keeps thousands when another table or the same column holds a list', async () => {
        const { sheets, warnings } = await sheetsOf([[['Rooms', 'Floor'], ['1,2', 'Ground'], ['3,4', 'First']], [['Item', 'Price', 'Paid'], ['Rent', '$24,000', '$12,000']], [['Field', 'Value'], ['Rooms', '5,6'], ['Price', '12,500']]]);
        expect(sheets).toEqual([[['Rooms', 'Floor'], [1.2, 'Ground'], [3.4, 'First']], [['Item', 'Price', 'Paid'], ['Rent', 24000, 12000]], [['Field', 'Value'], ['Rooms', 5.6], ['Price', 12500]]]);
        expect(warnings).toEqual([]);
    });

    it('does not let a list settle what a dot means', async () => {
        const { rows, warnings } = await cellsOf([['Note', 'Weight'], ['12,13', '24.821'], ['7', '3.162']]);
        expect(rows).toEqual([['Note', 'Weight'], [12.13, '24.821'], [7, '3.162']]);
        expect(warnings).toEqual([expect.stringMatching(/^2 numbers such as 24\.821 stay as text/)]);
    });

    it('reads a rate by its own column only', async () => {
        const { rows, warnings } = await cellsOf([['Note', 'Rate', 'Loan'], ['1,2', '6.875%', '250,000']]);
        expect(rows).toEqual([['Note', 'Rate', 'Loan'], [1.2, 0.06875, 250000]]);
        expect(warnings).toEqual([]);
        expect((await cellsOf([['Zins', 'Rabatt', 'Betrag'], ['6.875%', '6,875 %', '1.234,50']])).rows[1]).toEqual([0.06875, 0.06875, 1234.5]);
    });

    it.each(['tables', 'pages'] as const)('does not take an address for grouped thousands (%s)', async (layout) => {
        const { sheets, warnings } = await sheetsOf([
            [['Prefix', 'Mask', 'Hosts'], ['/20', '255.255.240.0', '4,094'], ['/25', '255.255.255.128', '1,126']],
            [['Item', 'Price'], ['Server', '$2,450'], ['Switch', '$1,125']],
            [['Setting', 'Value', 'Unit'], ['Gateway', '192.168.100.101', '-'], ['Lease', '86,400', 's']],
        ], { layout });
        expect(sheets).toEqual([
            [['Prefix', 'Mask', 'Hosts'], ['/20', '255.255.240.0', 4094], ['/25', '255.255.255.128', 1126]],
            [['Item', 'Price'], ['Server', 2450], ['Switch', 1125]],
            [['Setting', 'Value', 'Unit'], ['Gateway', '192.168.100.101', '-'], ['Lease', 86400, 's']],
        ]);
        expect(warnings).toEqual([]);
    });

    it('keeps thousands next to a number whose dots group thousands', async () => {
        const { sheets, warnings } = await sheetsOf([[['Account', 'Name', 'Amount'], ['100.200.300', 'Cash', '12,500']], [['Field', 'Value'], ['Total', '1.234.567'], ['Paid', '12,500']]]);
        expect(sheets.map((rows) => rows.map((row) => row[row.length - 1]))).toEqual([['Amount', 12500], ['Value', 1234567, 12500]]);
        expect(warnings).toEqual([]);
        // Nothing here speaks against dots that group thousands.
        expect((await cellsOf([['Einwohner', 'Haushalte'], ['1.234.567', '12.500'], ['2.345.678', '1.250']])).rows).toEqual([['Einwohner', 'Haushalte'], [1234567, 12500], [2345678, 1250]]);
    });

    it('reads a rate next to a list in the same column', async () => {
        const { rows, warnings } = await cellsOf([['See notes', '1,2'], ['Rate', '6.875%'], ['Years', '30']]);
        expect(rows).toEqual([['See notes', 1.2], ['Rate', 0.06875], ['Years', 30]]);
        expect(warnings).toEqual([]);
        expect((await cellsOf([['See notes', '3,14'], ['Rate', '6.875%']])).rows).toEqual([['See notes', 3.14], ['Rate', 0.06875]]);
    });

    it('reads a German table', async () => {
        const { rows, warnings } = await cellsOf([['Menge', 'Gewicht', 'Betrag'], ['1.234', '1,234', '1.234,50'], ['12.500', '2,500', '99,00']]);
        expect(rows).toEqual([['Menge', 'Gewicht', 'Betrag'], [1234, 1.234, 1234.5], [12500, 2.5, 99]]);
        expect(warnings).toEqual([]);
    });

    it('does not join numbers from two lines or words of a date', async () => {
        const { rows } = await cellsOf([['Left', 'Right'], ['100\n200', '12 05 2024'], ['3 4', '1 234 567']]);
        expect(rows).toEqual([['Left', 'Right'], ['100 200', '12 05 2024'], ['3 4', 1234567]]);
    });

    it('joins a long number with a space or the end of a line behind its comma, but no list', async () => {
        const { rows } = await cellsOf([['Budget', 'Notes'], ['11,66,80,\n196.20', '12,\n14'], ['2,71,16, 107.20', '12, 14'], ['1,234,\n567', '1,2,3,\n4'], ['1,234\n5,678', '1,250, 3,400']]);
        expect(rows).toEqual([['Budget', 'Notes'], [116680196.2, '12, 14'], [27116107.2, '12, 14'], [1234567, '1,2,3, 4'], ['1,234 5,678', '1,250, 3,400']]);
    });

    it('does not make amounts smaller because of pairs in another column', async () => {
        const { rows, warnings } = await cellsOf([['Particulars', 'Note', '2024'], ['Property', '12,10', '43,000'], ['Receivables', '22,21', '15,300'], ['Fit out', '9', '$54,000']]);
        expect(rows.map((row) => row[2])).toEqual([2024, 43000, 15300, 54000]);
        expect(warnings).toEqual([]);
        expect((await cellsOf([['Scheme', 'Years', 'Paid'], ['Roads', '2022,23', '41,500'], ['Water', '2021,22', '14,120']])).rows.map((row) => row[2])).toEqual(['Paid', 41500, 14120]);
    });

    it('does not make amounts smaller because of a page from another country', async () => {
        const { sheets, warnings } = await sheetsOf([
            [['Model', 'Price USD'], ['P-10', '$1,200'], ['P-20', '$12,000']],
            [['Name', 'Salary'], ['Asha', '85,000'], ['Ravi', '62,500']],
            [['Modell', 'Menge', 'Preis'], ['P-10', '1.250', '1.100,00 €'], ['P-20', '12.500', '49,90 €']],
        ], { layout: 'pages' });
        expect(sheets.map((rows) => rows.slice(1).map((row) => row.slice(1)))).toEqual([[[1200], [12000]], [[85000], [62500]], [[1250, 1100], [12500, 49.9]]]);
        expect(warnings).toEqual([]);
    });

    it('reads three decimals next to prices with a decimal comma, but not in a column of money or whole numbers', async () => {
        const { rows, warnings } = await cellsOf([['Menge', 'Preis', 'USD', 'GBP'], ['1,000', '1.250,00', '1,200', '950'], ['12,500', '49,90', '3,500', '2,900']]);
        expect(rows).toEqual([['Menge', 'Preis', 'USD', 'GBP'], [1, 1250, 1200, 950], [12.5, 49.9, 3500, 2900]]);
        expect(warnings).toEqual([]);
        expect((await cellsOf([['Stück', 'Preis'], ['1,000', '49,90 €']])).rows[1]).toEqual([1, 49.9]);
        expect((await cellsOf([['Pieces', 'Rooms'], ['1,000', '49,40']])).rows[1]).toEqual([1000, 49.4]);
    });

    it.each([
        ['1.234', ',', 1234], ['1.234', '.', 1.234], ['1,234', ',', 1.234], ['1,234', '.', 1234], ['1 234,567', null, 1234.567], ['1’234.50', null, 1234.5],
        ['0.125', null, 0.125], ['0,125', null, 0.125], ['2.350 €', ',', 2350], ['1.234.567', null, 1234567], ['1,00,00,000', null, 10000000],
        ['1.200.000.000', null, 1200000000], ['20.244.221.077', null, 20244221077], ['(72.146.170.000)', null, -72146170000], ['6.150.100.200', ',', 6150100200],
        ['100,00,00,000', null, 1000000000], ['4437,68,85,911.63', null, 44376885911.63], ['1,234,56,78,901', null, 12345678901], ['(0,250)', ',', -0.25],
    ] as const)('reads %s with the sign %s', (text, sign, value) => expect(parseNumber(text, sign)?.value).toBeCloseTo(value));

    it.each(['1.234', '12.500 €', '12 05 2024', '3 4', '12.05.2024', '1 23', '1.234 567', '12.', '(0,255)', '192.168.100.101', '123,45,678'])('leaves %s as text', (text) => expect(parseNumber(text)).toBeNull());

    it('finds the decimal sign of a column', () => {
        expect(decimalSign(['1.234', '12.500'])).toBeNull();
        expect(decimalSign(['1.234', '12,5'])).toBe(',');
        expect(decimalSign(['1.234', '12.5'])).toBe('.');
        expect(decimalSign(['1.234', '1.234.567'])).toBe(',');
        expect(decimalSign(['12.5', '12,5'])).toBeNull();
        expect(decimalSign(['12.05.2024', 'Total', '1.234'])).toBeNull();
        expect(decimalSign(['1.234.567', '0.5'])).toBeNull();
        expect(decimalSign(['1.234.567', '12,500'])).toBeNull();
        expect(decimalSign(['1.234.567', '12,500', '0,5'])).toBe(',');
        expect(decimalSign(['192.168.100.101', '1.234'])).toBeNull();
        expect(decimalSign(['6.150.100.200', '71.200.000.000'])).toBe(',');
    });

    it('finds the sign of a long column fast', () => {
        const column = Array.from({ length: 40_000 }, (_, index) => `${100 + (index % 900)}.${100 + Math.floor(index / 900)}.500`);
        const start = performance.now();
        expect(decimalSign(column)).toBe(',');
        // A laptop on battery took 20 s when every number was looked up in the list of the others, and now takes 1 s.
        expect(performance.now() - start).toBeLessThan(5000);
    });

    it.each([
        ['1,234.50', '.'], ['1.234,50', ','], ['1,212,500', '.'], ['1.212.500', ','], ['41.51', '.'], ['0,50', ','], ['1 234,50', ','], ['$3.5', '.'], ['0,5 €', ','],
        ['5,6', null], ['3, 4', null], ['12,13', null], ['(12,13)', null], ['12,13 %', ','], ['13,12', ','], ['1.1', null], ['1.234', null], ['12,500', null], ['$3.459', null], ['1.2,3', null], ['12.05.2024', null],
    ] as const)('takes from %s the sign %s for other columns', (text, sign) => expect(provenSign([text])).toBe(sign));

    it('does not take a list for a decimal number', () => {
        expect(decimalSign(['3,4', '1.234'])).toBeNull();
        expect(decimalSign(['5,6', '12,500'])).toBeNull();
        expect(decimalSign(['3,14', '12,500'])).toBeNull();
        expect(decimalSign(['1,2', '6.875%'])).toBeNull();
        expect(decimalSign(['0,5', '1,250'])).toBe(',');
        expect(decimalSign(['3,75', '1.234'])).toBe(',');
    });
});

interface PrintedPage { header?: string; body?: string; footer?: string }

const printed = async (pages: PrintedPage[]): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const { header, body, footer } of pages) {
        const page = doc.addPage([595, 842]);
        if (header) page.drawText(header, { x: 60, y: 800, size: 10, font });
        if (body) page.drawText(body, { x: 60, y: 600, size: 11, font });
        if (footer) page.drawText(footer, { x: 60, y: 30, size: 10, font });
    }
    return doc.save();
};

/** What Word shows on each page: every page starts with a page break or a new section, and page number fields count on. */
const shownPages = async (bytes: Uint8Array): Promise<Required<PrintedPage>[]> => {
    const [document, relations] = [await unzip(bytes, 'word/document.xml'), await unzip(bytes, 'word/_rels/document.xml.rels')];
    const partOf = async (section: string, kind: 'header' | 'footer') => {
        const id = new RegExp(`<w:${kind}Reference [^>]*r:id="([^"]+)"`).exec(section)?.[1];
        const target = id && new RegExp(`<Relationship (?=[^>]*Id="${id}")[^>]*Target="([^"]+)"`).exec(relations)?.[1];
        return target ? unzip(bytes, `word/${target}`) : null;
    };
    const textOf = (xml: string, number: number) => xml.replace(/<w:instrText[^>]*>PAGE<\/w:instrText>/g, String(number)).replace(/<[^>]+>/g, '');
    const pages: Required<PrintedPage>[] = [];
    let number = 0;
    // Word goes on with the header of the section before when a section names none.
    let [header, footer] = ['', ''];
    // The settings of a section stand inside its last paragraph, before the text.
    const ordered = document.replace(/(<w:sectPr.*?<\/w:sectPr>)(.*?<\/w:p>)/g, '$2$1');
    for (const section of ordered.split('</w:sectPr>').slice(0, -1)) {
        header = await partOf(section, 'header') ?? header;
        footer = await partOf(section, 'footer') ?? footer;
        const start = /<w:pgNumType [^>]*w:start="(\d+)"/.exec(section)?.[1];
        if (start) number = Number(start) - 1;
        for (const part of section.slice(0, section.lastIndexOf('<w:sectPr')).split('<w:pageBreakBefore/>')) {
            number += 1;
            pages.push({ header: textOf(header, number), body: textOf(part, number), footer: textOf(footer, number) });
        }
    }
    return pages;
};

/** The headers and footers of a file whose text runs on. {n} is the page number that Word fills in. */
const flowOf = async (bytes: Uint8Array) => {
    const [document, relations, settings] = [await unzip(bytes, 'word/document.xml'), await unzip(bytes, 'word/_rels/document.xml.rels'), await unzip(bytes, 'word/settings.xml')];
    const textOf = (xml: string) => xml.replace(/<w:instrText[^>]*>PAGE<\/w:instrText>/g, '{n}').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/\n+/g, '\n').trim();
    const part = async (kind: 'header' | 'footer', type: string) => {
        const id = new RegExp(`<w:${kind}Reference (?=[^>]*w:type="${type}")[^>]*r:id="([^"]+)"`).exec(document)?.[1];
        const target = id && new RegExp(`<Relationship (?=[^>]*Id="${id}")[^>]*Target="([^"]+)"`).exec(relations)?.[1];
        return target ? textOf(await unzip(bytes, `word/${target}`)) : undefined;
    };
    return {
        sections: document.match(/<w:sectPr/g)!.length,
        /** Pages that have to begin at a certain place. */
        breaks: (document.match(/<w:type w:val="nextPage"\/>|<w:pageBreakBefore\/>/g) ?? []).length,
        start: /<w:pgNumType [^>]*w:start="(-?\d+)"/.exec(document)?.[1],
        body: textOf(document).split('\n'),
        titlePage: /<w:titlePg\/>/.test(document),
        evenAndOdd: /<w:evenAndOddHeaders\/>/.test(settings),
        headers: [await part('header', 'default'), await part('header', 'even'), await part('header', 'first')],
        footers: [await part('footer', 'default'), await part('footer', 'even'), await part('footer', 'first')],
    };
};

describe('running headers in pdf to word', () => {
    const convert = async (pages: PrintedPage[], options: Partial<word.PdfToWordOptions> = {}) =>
        shownPages(only((await word.run([asFile(await printed(pages))], { ...word.DEFAULT_PDF_TO_WORD_OPTIONS, ...options }, quiet)).outputs));
    const flow = async (pages: PrintedPage[], options: Partial<word.PdfToWordOptions> = {}) =>
        flowOf(only((await word.run([asFile(await printed(pages))], { ...word.DEFAULT_PDF_TO_WORD_OPTIONS, layout: 'flow', ...options }, quiet)).outputs));
    const texts = (pages: PrintedPage[]) => pages.map(({ body }) => body);
    const contract = (count: number, offset = 0): PrintedPage[] => Array.from({ length: count }, (_, index) => ({
        header: 'Contract 4711 - confidential', body: `Clause ${'abcdefgh'[index]}`, footer: `Page ${index + 1 + offset} of ${count + offset}`,
    }));

    it('keeps them when the first page has none', async () => {
        const pages = [{ header: '', body: 'Cover', footer: '' }, ...contract(4, 1)];
        expect(await convert(pages)).toEqual(pages);
        expect(await flow(pages)).toMatchObject({
            sections: 1, breaks: 0, titlePage: true, start: undefined, body: texts(pages),
            headers: ['Contract 4711 - confidential', undefined, ''], footers: ['Page {n} of 5', undefined, ''],
        });
    });

    it('shows the own header on every page', async () => {
        const pages = [1001, 1002, 1003].map((number) => ({ header: `Invoice ${number}`, body: `Total of ${number}`, footer: '' }));
        expect(await convert(pages)).toEqual(pages);
    });

    it('puts headers that change back into running text, where nothing gets lost', async () => {
        const pages = [1001, 1001, 1002, 1003].map((number, index) => ({ header: `Invoice ${number}`, body: `Sheet ${'abcd'[index]}`, footer: '' }));
        expect(await flow(pages)).toMatchObject({
            sections: 1, breaks: 0, start: undefined, headers: [undefined, undefined, undefined],
            body: ['Invoice 1001', 'Sheet a', 'Sheet b', 'Invoice 1002', 'Sheet c', 'Invoice 1003', 'Sheet d'],
        });
    });

    it('lets the text of a book with alternating headers run on', async () => {
        const pages = Array.from({ length: 12 }, (_, index) => ({ header: index % 2 === 0 ? `Chapter One ${index + 1}` : `${index + 1} The Long Book`, body: `Words ${'abcdefghijkl'[index]}`, footer: '' }));
        expect(await flow(pages)).toMatchObject({
            sections: 1, breaks: 0, evenAndOdd: true, titlePage: false, start: undefined, body: texts(pages),
            headers: ['Chapter One {n}', '{n} The Long Book', undefined], footers: [undefined, undefined, undefined],
        });
        // Page 2 comes first here, and its header has to stay on the even pages.
        expect(await flow(pages, { ranges: '2-12' })).toMatchObject({ sections: 1, start: '2', headers: ['Chapter One {n}', '{n} The Long Book', undefined] });
        expect(await convert(pages)).toEqual(pages);
    });

    it('does not take the label of a chart for a header', async () => {
        const pages = contract(5);
        const doc = await PDFDocument.load(await printed(pages));
        doc.getPage(2).drawText('20', { x: 300, y: 770, size: 9 });
        const { outputs } = await word.run([asFile(await doc.save())], { ...word.DEFAULT_PDF_TO_WORD_OPTIONS, layout: 'flow' }, quiet);
        expect(await flowOf(only(outputs))).toMatchObject({
            sections: 1, breaks: 0, titlePage: false, start: undefined, body: ['Clause a', 'Clause b', '20', 'Clause c', 'Clause d', 'Clause e'],
            headers: ['Contract 4711 - confidential', undefined, undefined], footers: ['Page {n} of 5', undefined, undefined],
        });
    });

    it('never takes a part of a date or a time for the page number', async () => {
        const pages = Array.from({ length: 6 }, (_, index) => ({ header: '12/3/2024, 4:05 PM Opening hours', body: `News ${'abcdef'[index]}`, footer: `https://example.org/2/hours ${index + 1}/6` }));
        const wanted = { headers: ['12/3/2024, 4:05 PM Opening hours', undefined, undefined], footers: ['https://example.org/2/hours {n}/6', undefined, undefined] };
        expect(await flow(pages)).toMatchObject({ sections: 1, breaks: 0, body: texts(pages), ...wanted });
        expect(await flow(pages, { layout: 'pages' })).toMatchObject({ sections: 1, breaks: 6, ...wanted });
        expect(await convert(pages)).toEqual(pages);
    });

    it.each(['2024', '1040', '3'])('takes %s for plain text when it is the same on every page', async (header) => {
        const pages = Array.from({ length: 4 }, (_, index) => ({ header, body: `Line ${'abcd'[index]}`, footer: `Page ${index + 1} of 4` }));
        const wanted = { sections: 1, start: undefined, headers: [header, undefined, undefined], footers: ['Page {n} of 4', undefined, undefined] };
        expect(await flow(pages)).toMatchObject({ breaks: 0, body: texts(pages), ...wanted });
        expect(await flow(pages, { layout: 'pages' })).toMatchObject({ breaks: 4, ...wanted });
        expect(await convert(pages)).toEqual(pages);
    });

    it('goes on with printed numbers behind a cover, with or without words around them', async () => {
        const pages = [{ header: '', body: 'Cover', footer: '' }, ...contract(4).map((page, index) => ({ ...page, footer: `Seite ${index + 1} von 4` }))];
        expect(await flow(pages)).toMatchObject({ sections: 1, titlePage: true, start: '0', body: texts(pages), footers: ['Seite {n} von 4', undefined, ''] });
        expect(await convert(pages)).toEqual(pages);
        const plain = [{ header: '', body: 'Cover', footer: '' }, ...contract(9).map((page, index) => ({ ...page, footer: `0${index + 1}` }))];
        expect(await flow(plain)).toMatchObject({ sections: 1, start: '0', footers: ['0{n}', undefined, ''] });
    });

    it('keeps a second page number out of running text', async () => {
        const pages = Array.from({ length: 5 }, (_, index) => ({ header: String(index + 1001), body: `Words ${'abcde'[index]}`, footer: `Page ${index + 1} of 5` }));
        expect(await flow(pages)).toMatchObject({ sections: 1, breaks: 0, body: texts(pages), footers: ['Page {n} of 5', undefined, undefined] });
        expect(await convert(pages)).toEqual(pages);
    });

    it('puts the header of a few pages back into the text once, and copes with numbers that begin again', async () => {
        const pages = [...contract(3), ...contract(4).map((page) => ({ ...page, header: '' }))];
        expect(await flow(pages)).toMatchObject({
            sections: 1, breaks: 0, start: undefined, body: ['Contract 4711 - confidential', ...texts(pages)],
            headers: [undefined, undefined, undefined], footers: ['Page {n} of 4', undefined, 'Page {n} of 3'],
        });
        expect(await convert(pages)).toEqual(pages);
    });

    it('keeps the number of a letter whose first page has none', async () => {
        const pages = [{ body: 'Dear reader' }, { body: 'Yours', footer: '- 2 -' }];
        expect(await flow(pages)).toMatchObject({ sections: 1, breaks: 0, titlePage: true, start: undefined, body: texts(pages), footers: ['- {n} -', undefined, ''] });
    });

    it('reads the numbers of an article that stand apart from its headers', async () => {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const draw = (page: ReturnType<PDFDocument['addPage']>, items: [string, number, number][]) => items.forEach(([text, x, y]) => page.drawText(text, { x, y, size: 10, font }));
        for (let number = 1001; number <= 1009; number += 1) {
            const page = doc.addPage([595, 842]);
            draw(page, [[`Words ${'abcdefghi'[number - 1001]}`, 60, 600]]);
            if (number === 1001) draw(page, [['1001', 290, 30]]);
            else draw(page, number % 2 === 0 ? [[String(number), 60, 800], ['Smith et al.', 250, 800]] : [['On long titles', 250, 800], [String(number), 510, 800]]);
        }
        const { outputs } = await word.run([asFile(await doc.save())], { ...word.DEFAULT_PDF_TO_WORD_OPTIONS, layout: 'flow' }, quiet);
        expect(await flowOf(only(outputs))).toMatchObject({
            sections: 1, breaks: 0, start: '1001', evenAndOdd: true, titlePage: true, body: [...'abcdefghi'].map((letter) => `Words ${letter}`),
            headers: ['On long titles {n}', '{n} Smith et al.', ''], footers: ['', '', '{n}'],
        });
    });

    it('does not put a header on a last page without one', async () => {
        const pages = [...contract(4), { header: '', body: 'Annex', footer: '' }];
        expect(await convert(pages)).toEqual(pages);
    });

    it('keeps printed page numbers that do not start at one or skip pages', async () => {
        const pages = [{ header: '', body: 'Cover', footer: '' }, ...contract(4)];
        expect(await convert(pages)).toEqual(pages);
        expect(await convert(contract(6), { ranges: '2-3, 5-6' })).toEqual([1, 2, 4, 5].map((index) => contract(6)[index]));
    });

    it('keeps one section and counting page numbers when all pages are alike', async () => {
        const { outputs } = await word.run([asFile(await printed(contract(5)))], word.DEFAULT_PDF_TO_WORD_OPTIONS, quiet);
        expect((await unzip(only(outputs), 'word/document.xml')).match(/<w:sectPr/g)).toHaveLength(1);
        expect(await shownPages(only(outputs))).toEqual(contract(5));
    });

    it('keeps a page that holds nothing but its header and footer', async () => {
        const pages = contract(5);
        pages[2] = { ...pages[2], body: '' };
        expect(await convert(pages)).toEqual(pages);
    });

    it('keeps the page breaks when pictures are left out', async () => {
        const pages = contract(5);
        pages[2] = { ...pages[2], body: '' };
        const doc = await PDFDocument.load(await printed(pages));
        const photo = await doc.embedJpg(await noisyPhoto(60, 50));
        for (const index of [2, 3]) doc.getPage(index).drawImage(photo, { x: 60, y: 640, width: 120, height: 100 });
        const { outputs } = await word.run([asFile(await doc.save())], { ...word.DEFAULT_PDF_TO_WORD_OPTIONS, images: false }, quiet);
        expect(await shownPages(only(outputs))).toEqual(pages);
    });
});

describe('attached files in pdf to pdf/a', () => {
    const N = PDFName.of;

    /** Everything a file holds, unpacked, also what nothing refers to. */
    const inside = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).context.enumerateIndirectObjects().map(([, object]) => {
        if (object instanceof PDFInvalidObject) {
            const raw = new Uint8Array(object.sizeInBytes());
            object.copyBytesInto(raw, 0);
            return new TextDecoder('latin1').decode(raw);
        }
        if (!(object instanceof PDFRawStream)) return object.toString();
        const filter = String(object.dict.lookup(N('Filter')));
        const plain = filter.includes('Flate') ? decodePDFRawStream(object).decode() : object.contents;
        return `${object.dict}${new TextDecoder('latin1').decode(plain)}`;
    }).join('\n');

    const convert = async (doc: PDFDocument) => {
        const { outputs, warnings } = await pdfa.run([asFile(await doc.save(), 'invoice.pdf')], pdfa.DEFAULT_PDF_TO_PDFA_OPTIONS, quiet);
        return { text: await inside(only(outputs)), warnings };
    };

    it('leaves nothing of them in the file', async () => {
        const doc = await PDFDocument.load(await makePdf(['Invoice']));
        await doc.attach(new TextEncoder().encode('secret in the list'), 'list.txt', { mimeType: 'text/plain' });
        const { context } = doc;
        const spec = (text: string) => context.obj({ Type: 'Filespec', F: PDFString.of('more.txt'), EF: { F: context.register(context.flateStream(text, { Type: 'EmbeddedFile' })) } });
        const page = doc.getPage(0);
        page.node.set(N('Annots'), context.obj([context.register(context.obj({ Type: 'Annot', Subtype: 'FileAttachment', Rect: [10, 10, 30, 30], FS: context.register(spec('secret behind a clip')) }))]));
        // Newer files can name an attachment on the page as well.
        page.node.set(N('AF'), context.obj([spec('secret of the page')]));
        const before = await inside(await doc.save());
        for (const text of ['secret in the list', 'secret behind a clip', 'secret of the page']) expect(before).toContain(text);

        const { text, warnings } = await convert(doc);
        expect(text).not.toMatch(/EmbeddedFile|secret/);
        expect(text).toContain('LiberationSans');
        expect(warnings?.[0]).toMatch(/^invoice\.pdf: 3 attached files were left out\./);
    });

    it.each(['array', 'numbers', 'loop', 'names'])('converts a file with a broken list of attachments (%s)', async (kind) => {
        const doc = await PDFDocument.load(await makePdf(['Invoice']));
        const { context, catalog } = doc;
        const file = context.register(context.obj({ Type: 'Filespec', F: PDFString.of('a.txt'), EF: { F: context.register(context.flateStream('secret', { Type: 'EmbeddedFile' })) } }));
        const loop = context.nextRef();
        context.assign(loop, context.obj({ Kids: [loop, file], Names: [PDFString.of('a.txt'), file] }));
        const trees = { array: [PDFString.of('a.txt'), file], numbers: { Kids: [7, null, { Names: [3, file, 5] }], Names: 12 }, loop, names: { Names: [PDFString.of('a.txt'), file] } };
        catalog.set(N('Names'), kind === 'names' ? context.obj([trees.names] as never) : context.obj({ EmbeddedFiles: trees[kind as keyof typeof trees] } as never));
        const { text, warnings } = await convert(doc);
        expect(text).not.toMatch(/EmbeddedFile|secret/);
        expect(warnings).toEqual([expect.stringMatching(/^invoice\.pdf: 1 attached file was left out\./)]);
    });

    it('says how many were left out', async () => {
        const doc = await PDFDocument.load(await makePdf(['Invoice']));
        await doc.attach(new TextEncoder().encode('<invoice/>'), 'factur-x.xml', { mimeType: 'text/xml' });
        await doc.attach(new TextEncoder().encode('a;b'), 'hours.csv', { mimeType: 'text/csv' });
        const withNames = await pdfa.run([asFile(await doc.save(), 'invoice.pdf')], pdfa.DEFAULT_PDF_TO_PDFA_OPTIONS, quiet);
        expect(withNames.warnings).toEqual([expect.stringMatching(/^invoice\.pdf: 2 attached files were left out\./)]);
    });

    it('counts files behind a paper clip on the page', async () => {
        const doc = await PDFDocument.load(await makePdf(['Notes']));
        const { context } = doc;
        const file = context.register(context.obj({ Type: 'Filespec', F: PDFString.of('notes.txt'), EF: { F: context.register(context.flateStream('hello', { Type: 'EmbeddedFile' })) } }));
        doc.getPage(0).node.set(PDFName.of('Annots'), context.obj([context.register(context.obj({ Type: 'Annot', Subtype: 'FileAttachment', Rect: [10, 10, 30, 30], FS: file }))]));
        const { warnings } = await pdfa.run([asFile(await doc.save())], pdfa.DEFAULT_PDF_TO_PDFA_OPTIONS, quiet);
        expect(warnings?.[0]).toMatch(/^sample\.pdf: 1 attached file was left out\./);
    });

    it('counts a file once when two entries name it', async () => {
        const doc = await PDFDocument.load(await makePdf(['Invoice']));
        const { context, catalog } = doc;
        const data = context.register(context.flateStream('secret', { Type: 'EmbeddedFile' }));
        const file = (name: string) => context.register(context.obj({ Type: 'Filespec', F: PDFString.of(name), EF: { F: data, UF: data } }));
        catalog.set(N('Names'), context.obj({ EmbeddedFiles: { Names: [PDFString.of('a.txt'), file('a.txt')] } }));
        catalog.set(N('AF'), context.obj([file('b.txt')]));
        expect((await convert(doc)).warnings).toEqual([expect.stringMatching(/^invoice\.pdf: 1 attached file was left out\./)]);
    });

    it('does not keep the names of files that a page, a picture or a note names', async () => {
        const doc = await PDFDocument.load(await makePdf(['Invoice']));
        const { context } = doc;
        const page = doc.getPage(0);
        const file = (name: string) => context.register(context.obj({ Type: 'Filespec', F: PDFString.of(`${name}.xml`), EF: { F: context.register(context.flateStream('secret', { Type: 'EmbeddedFile' })) } }));
        page.node.set(N('AF'), context.obj([file('salary-page')]));
        const photo = await doc.embedJpg(await noisyPhoto(60, 50));
        page.drawImage(photo, { x: 50, y: 50, width: 60, height: 50 });
        await doc.flush();
        (context.lookup(photo.ref) as PDFRawStream).dict.set(N('AF'), context.obj([file('salary-picture')]));
        page.node.set(N('Annots'), context.obj([{ Type: 'Annot', Subtype: 'Link', Rect: [10, 10, 30, 30], AF: [file('salary-note')] }]));
        // A font can have this name as well, and has to stay.
        const font = await doc.embedFont(StandardFonts.Helvetica);
        page.node.setFontDictionary(N('AF'), font.ref);
        page.node.addContentStream(context.register(context.flateStream('BT /AF 24 Tf 50 300 Td (Plain) Tj ET')));
        const { text, warnings } = await convert(doc);
        expect(text).not.toMatch(/salary|secret/);
        expect(text).toMatch(/\/AF \d+ 0 R/);
        expect(warnings).toEqual([expect.stringMatching(/^invoice\.pdf: 3 attached files were left out\./)]);
    });

    it('does not keep their names in the structure of a tagged file', async () => {
        const doc = await PDFDocument.load(await makePdf(['Invoice']));
        const { context, catalog } = doc;
        const file = (name: string) => context.register(context.obj({
            Type: 'Filespec', F: PDFString.of(`${name}.xlsx`), UF: PDFString.of(`${name}.xlsx`), Desc: PDFString.of(`${name} of everyone`), EF: { F: context.register(context.flateStream('secret', { Type: 'EmbeddedFile' })) },
        }));
        const clip = context.register(context.obj({ Type: 'Annot', Subtype: 'FileAttachment', Rect: [10, 10, 30, 30], FS: file('salary-clip') }));
        doc.getPage(0).node.set(N('Annots'), context.obj([clip]));
        // An element of the structure needs no type, and goes on naming a note that the page has lost.
        catalog.set(N('StructTreeRoot'), context.obj({ Type: 'StructTreeRoot', K: [{ S: 'Part', AF: [file('salary-part')], K: [{ Type: 'OBJR', Obj: clip }] }] }));
        const { text, warnings } = await convert(doc);
        expect(text).toMatch(/StructTreeRoot/);
        expect(text).not.toMatch(/salary|secret/);
        expect(warnings).toContainEqual(expect.stringMatching(/^invoice\.pdf: 2 attached files were left out\./));
    });

    it('keeps what an object names that pdf-lib cannot read', async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([400, 600]);
        const { context } = doc;
        const raw = (text: string) => context.register(PDFInvalidObject.of(new TextEncoder().encode(text)));
        const letters = context.register(context.flateStream('letters of the font'));
        const font = context.register(context.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: 'Own', FontDescriptor: context.register(context.obj({ Type: 'FontDescriptor', FontName: 'Own', FontFile2: letters })) }));
        const colours = context.register(context.obj(['Indexed', 'DeviceRGB', 1, PDFString.of('green')]));
        const left = context.register(context.obj({ Left: PDFString.of('nobody names this') }));
        // A colour looks almost like a reference.
        const draw = `1 ${left.objectNumber} 0 RG BT /F1 20 Tf 10 10 Td (Text) Tj ET`;
        page.node.setXObject(N('Form'), raw(`<< /Type /XObject /Subtype /Form /BBox [0 --12 200 200] /Resources << /Font << /F1 ${font.objectNumber} 0 R >> >> /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
        page.node.setXObject(N('Image'), raw(`<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /Interpolate True /ColorSpace ${colours.objectNumber} 0 R /Length 1 >>\nstream\n1\nendstream`));
        page.node.addContentStream(context.register(context.flateStream('/Form Do /Image Do')));
        // A broken object that nothing refers to is no reason to keep anything.
        raw(`<< /Broken --1 /Old ${left.objectNumber} 0 R >>`);
        const { text } = await convert(doc);
        for (const kept of ['--12', 'letters of the font', '/Interpolate True', '(green)']) expect(text).toContain(kept);
        expect(text).not.toContain('nobody names this');
    });

    it('does not mistake a font for an attached file because of its name', async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([400, 600]);
        const font = await doc.embedFont(StandardFonts.Helvetica);
        page.node.setFontDictionary(N('EF'), font.ref);
        page.node.addContentStream(doc.context.register(doc.context.flateStream('BT /EF 24 Tf 50 500 Td (Plain) Tj ET')));
        const bytes = await doc.save();
        const { context } = await PDFDocument.load(bytes);
        const embedded = context.enumerateIndirectObjects().find(([, object]) => object instanceof PDFDict && object.lookup(N('BaseFont')))![1] as PDFDict;
        embedded.set(N('ToUnicode'), context.register(context.flateStream('')));
        const { outputs, warnings } = await pdfa.run([asFile(bytes)], pdfa.DEFAULT_PDF_TO_PDFA_OPTIONS, quiet);
        expect(warnings).toEqual([]);
        expect(await inside(only(outputs))).toMatch(/\/EF \d+ 0 R/);
        expect(await textOf(only(outputs))).toEqual(['Plain']);
    });

    it('says nothing without attachments', async () => {
        expect((await pdfa.run([asFile(await makePdf(['Plain']))], pdfa.DEFAULT_PDF_TO_PDFA_OPTIONS, quiet)).warnings).toEqual([]);
    });
});

describe('pictures in pdf to jpg', () => {
    const options = { ...images.DEFAULT_PDF_TO_IMAGE_OPTIONS, mode: 'pictures' as const };
    const N = PDFName.of;

    const pixelsOf = async (bytes: Uint8Array) => {
        const { source, width, height } = await decodeImage(bytes);
        const canvas = createCanvas(width, height);
        get2d(canvas).drawImage(source, 0, 0);
        return { width, height, data: [...get2d(canvas).getImageData(0, 0, width, height).data] };
    };

    /** Every pixel has its own colour, so a shift or a blur shows. */
    const screenshot = async (clear = false) => {
        await prepareCanvas();
        const canvas = createCanvas(40, 30);
        const image = get2d(canvas).createImageData(40, 30);
        for (let index = 0; index < image.data.length; index += 4) image.data.set([(index * 7) % 256, (index * 13) % 256, (index * 29) % 256, clear && index < 400 ? 0 : 255], index);
        get2d(canvas).putImageData(image, 0, 0);
        return encodeCanvas(canvas, 'image/png');
    };

    const pdfWith = async (add: (doc: PDFDocument) => Promise<void>) => {
        const doc = await PDFDocument.create();
        doc.addPage([400, 400]);
        await add(doc);
        return asFile(await doc.save());
    };

    it('saves photos as they are and screenshots as PNG with the same pixels', async () => {
        const [photo, screen] = [await noisyPhoto(60, 50), await screenshot()];
        const file = await pdfWith(async (doc) => {
            doc.getPage(0).drawImage(await doc.embedJpg(photo), { x: 0, y: 0, width: 100, height: 100 });
            doc.getPage(0).drawImage(await doc.embedPng(screen), { x: 100, y: 0, width: 100, height: 100 });
        });
        const { outputs, warnings } = await images.run([file], options, quiet);
        expect(outputs.map(({ filename, mimeType }) => [filename, mimeType])).toEqual([['sample-picture-1.jpg', 'image/jpeg'], ['sample-picture-2.png', 'image/png']]);
        expect(outputs[0].bytes).toEqual(photo);
        expect(await pixelsOf(outputs[1].bytes)).toEqual(await pixelsOf(screen));
        expect(warnings).toEqual([]);
    });

    it('takes the see-through parts along and does not save them as a picture', async () => {
        const screen = await screenshot(true);
        const { outputs } = await images.run([await pdfWith(async (doc) => { doc.getPage(0).drawImage(await doc.embedPng(screen)); })], options, quiet);
        const { data } = await pixelsOf(only(outputs));
        expect([data[3], data[data.length - 1]]).toEqual([0, 255]);
    });

    it('passes over a picture that is see-through everywhere, which is no damage', async () => {
        const photo = await noisyPhoto(60, 50);
        const file = async (withPhoto: boolean) => pdfWith(async (doc) => {
            const { context } = doc;
            const base = { Type: 'XObject', Subtype: 'Image', BitsPerComponent: 8, Width: 40, Height: 30 };
            const mask = context.register(context.flateStream(new Uint8Array(40 * 30), { ...base, ColorSpace: 'DeviceGray' }));
            context.register(context.flateStream(new Uint8Array(40 * 30 * 3).fill(90), { ...base, ColorSpace: 'DeviceRGB', SMask: mask }));
            if (withPhoto) doc.getPage(0).drawImage(await doc.embedJpg(photo));
        });
        const { outputs, warnings } = await images.run([await file(true)], options, quiet);
        expect(outputs.map(({ bytes }) => bytes)).toEqual([photo]);
        expect(warnings).toEqual([]);
        await expect(images.run([await file(false)], options, quiet)).rejects.toThrow('sample.pdf has no pictures to take out. Save its pages as images instead.');
    });

    it('unpacks photos behind a second filter, and reads palettes', async () => {
        const photo = await noisyPhoto(60, 50);
        const file = await pdfWith(async (doc) => {
            const { context } = doc;
            const base = { Type: 'XObject', Subtype: 'Image', BitsPerComponent: 8 };
            const packed = context.flateStream(photo, { ...base, Width: 60, Height: 50, ColorSpace: 'DeviceRGB' });
            packed.dict.set(N('Filter'), context.obj(['FlateDecode', 'DCTDecode']));
            context.register(packed);
            context.register(context.flateStream(new Uint8Array([0, 1]), { ...base, Width: 2, Height: 1, ColorSpace: ['Indexed', 'DeviceRGB', 1, context.register(context.flateStream(new Uint8Array([255, 0, 0, 0, 0, 255])))] }));
        });
        const { outputs } = await images.run([file], options, quiet);
        expect(outputs[0].bytes).toEqual(photo);
        expect((await pixelsOf(outputs[1].bytes)).data).toEqual([255, 0, 0, 255, 0, 0, 255, 255]);
    });

    it('says which pictures were left out', async () => {
        const file = await pdfWith(async (doc) => {
            doc.getPage(0).drawImage(await doc.embedJpg(await noisyPhoto(60, 50)));
            const { context } = doc;
            context.register(context.flateStream(new Uint8Array(6000 * 750), { Type: 'XObject', Subtype: 'Image', Width: 6000, Height: 6000, BitsPerComponent: 1, ColorSpace: 'DeviceGray' }));
        });
        const { outputs, warnings } = await images.run([file], options, quiet);
        expect(outputs).toHaveLength(1);
        expect(warnings).toEqual([expect.stringMatching(/^sample\.pdf: 1 picture was too large/)]);
    });

    describe('with a damaged picture', () => {
        const base = { Type: 'XObject', Subtype: 'Image', BitsPerComponent: 8, Width: 60, Height: 50, ColorSpace: 'DeviceRGB' };
        const colours = new Uint8Array(60 * 50 * 3).map((_, index) => (index * 31) % 251);
        type Add = (context: PDFDocument['context'], photo: Uint8Array) => PDFRawStream;
        const stream = (context: PDFDocument['context'], contents: Uint8Array, dict: Record<string, string | number | string[]>) => PDFRawStream.of(context.obj({ ...base, ...dict, Length: contents.length }), contents);
        const packed = (context: PDFDocument['context'], data: Uint8Array = colours) => context.flateStream(data, {}).getContents();

        /** The photo up to a mark of its header, without the mark: C0 brings the size, DA the picture data. */
        const until = (photo: Uint8Array, mark: number) => photo.slice(0, photo.findIndex((byte, index) => byte === 0xff && photo[index + 1] === mark));
        const jp2 = [0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 13, 10, 0x87, 10];

        const damaged: [string, Add][] = [
            ['a photo behind a broken filter', (context, photo) => stream(context, packed(context, photo).slice(0, 300), { Filter: ['FlateDecode', 'DCTDecode'] })],
            ['a photo without its beginning', (context, photo) => stream(context, photo.slice(900), { Filter: 'DCTDecode' })],
            ['an empty photo', (context) => stream(context, new Uint8Array(), { Filter: 'DCTDecode' })],
            ['a width that is a name', (context) => stream(context, packed(context), { Filter: 'FlateDecode', Width: 'Wide' })],
            ['no size', (context) => { const image = stream(context, packed(context), { Filter: 'FlateDecode' }); for (const key of ['Width', 'Height']) image.dict.delete(N(key)); return image; }],
            ['a photo of zeros', (context) => stream(context, new Uint8Array(3000).fill(0xff, 0, 1).fill(0xd8, 1, 2), { Filter: 'DCTDecode' })],
            ['a photo that breaks off before its size', (context, photo) => stream(context, until(photo, 0xc0), { Filter: 'DCTDecode' })],
            ['a photo that breaks off before its data', (context, photo) => stream(context, until(photo, 0xda), { Filter: 'DCTDecode' })],
            ['a photo with stray bytes that breaks off before its data', (context, photo) => stream(context, new Uint8Array([10, 10, ...until(photo, 0xda)]), { Filter: 'DCTDecode' })],
            ['a photo without a height', (context, photo) => stream(context, photo.slice().fill(0, until(photo, 0xc0).length + 5, until(photo, 0xc0).length + 7), { Filter: 'DCTDecode' })],
            ['a JPEG 2000 photo of zeros', (context) => stream(context, new Uint8Array([...jp2, ...new Uint8Array(3000)]), { Filter: 'JPXDecode' })],
            ['a height that is not a whole number', (context) => stream(context, packed(context), { Filter: 'FlateDecode', Height: 50.4 })],
            ['a width that is not a whole number', (context) => stream(context, packed(context), { Filter: 'FlateDecode', Width: 60.4 })],
            ['a height of zero', (context) => stream(context, packed(context), { Filter: 'FlateDecode', Height: 0 })],
            ['broken Flate data', (context) => stream(context, packed(context).slice(20), { Filter: 'FlateDecode' })],
            ['Flate data that breaks off', (context) => stream(context, packed(context).slice(0, -40), { Filter: 'FlateDecode' })],
            ['Flate data for half of the lines', (context) => stream(context, packed(context, colours.slice(0, colours.length / 2)), { Filter: 'FlateDecode' })],
            ['no data', (context) => stream(context, new Uint8Array(), {})],
            ['broken JBIG2 data', (context) => stream(context, new Uint8Array(200).fill(77), { Filter: 'JBIG2Decode', ColorSpace: 'DeviceGray', BitsPerComponent: 1 })],
            ['no number of bits', (context) => { const image = stream(context, packed(context), { Filter: 'FlateDecode' }); image.dict.delete(N('BitsPerComponent')); return image; }],
        ];

        it.each(damaged)('keeps the others and says so: %s', async (_name, add) => {
            const photo = await noisyPhoto(60, 50);
            const file = await pdfWith(async (doc) => {
                doc.context.register(add(doc.context, photo));
                doc.getPage(0).drawImage(await doc.embedJpg(photo));
            });
            const { outputs, warnings } = await images.run([file], options, quiet);
            expect(outputs.map(({ filename }) => filename)).toEqual(['sample-picture-1.jpg']);
            expect(outputs[0].bytes).toEqual(photo);
            expect(warnings).toEqual(['sample.pdf: 1 picture could not be read and was left out. It may be damaged.']);
        });

        it.each([[1000, 997, true], [1000, 950, true], [1000, 949, false], [10, 9, true], [10, 8, false]])('of %i lines, saves a picture with %i: %s', async (height, lines, saved) => {
            const photo = await noisyPhoto(60, 50);
            const file = await pdfWith(async (doc) => {
                doc.getPage(0).drawImage(await doc.embedJpg(photo));
                doc.context.register(stream(doc.context, packed(doc.context, new Uint8Array(60 * 3 * lines).fill(200)), { Filter: 'FlateDecode', Height: height }));
            });
            const { outputs, warnings } = await images.run([file], options, quiet);
            expect(outputs).toHaveLength(saved ? 2 : 1);
            expect(warnings).toHaveLength(saved ? 0 : 1);
            if (saved) expect((await pixelsOf(outputs[1].bytes)).height).toBe(height);
        });

        it('saves photos as they are when only the end of their data is missing', async () => {
            const photo = (await noisyPhoto(60, 50)).slice(0, -200);
            // The smallest beginning of a JPEG 2000 file with picture data in it.
            const other = new Uint8Array([...jp2, 0, 0, 0, 0, 0x6a, 0x70, 0x32, 0x63, 0xff, 0x4f, 0xff, 0x51, 0, 41]);
            const file = await pdfWith(async ({ context }) => {
                context.register(stream(context, photo, { Filter: 'DCTDecode' }));
                context.register(stream(context, other, { Filter: 'JPXDecode' }));
            });
            const { outputs, warnings } = await images.run([file], options, quiet);
            expect(outputs.map(({ filename, bytes }) => [filename, bytes])).toEqual([['sample-picture-1.jpg', photo], ['sample-picture-2.jp2', other]]);
            expect(warnings).toEqual([]);
        });

        it('counts them, and explains when there is no other picture', async () => {
            const broken = damaged.slice(0, 2).map(([, add]) => add);
            const photo = await noisyPhoto(60, 50);
            const file = async (whole: boolean) => pdfWith(async (doc) => {
                for (const add of broken) doc.context.register(add(doc.context, photo));
                if (whole) doc.getPage(0).drawImage(await doc.embedJpg(photo));
            });
            expect((await images.run([await file(true)], options, quiet)).warnings).toEqual(['sample.pdf: 2 pictures could not be read and were left out. They may be damaged.']);
            await expect(images.run([await file(false)], options, quiet)).rejects.toThrow('sample.pdf has no pictures that can be read. Save its pages as images instead.');
        });

        it('takes out a whole picture whose data lacks its end mark', async () => {
            const file = await pdfWith(async ({ context }) => { context.register(stream(context, deflateSync(colours, { finishFlush: constants.Z_SYNC_FLUSH }), { Filter: 'FlateDecode' })); });
            const { outputs, warnings } = await images.run([file], options, quiet);
            expect((await pixelsOf(only(outputs))).data.filter((_, index) => index % 4 !== 3)).toEqual([...colours]);
            expect(warnings).toEqual([]);
        });

        it('draws a photo that begins with stray bytes, because nothing else could open it', async () => {
            const photo = await noisyPhoto(60, 50);
            const file = await pdfWith(async ({ context }) => { context.register(stream(context, new Uint8Array([10, 10, ...photo]), { Filter: 'DCTDecode' })); });
            const { outputs, warnings } = await images.run([file], options, quiet);
            expect(outputs.map(({ mimeType }) => mimeType)).toEqual(['image/png']);
            expect(await pixelsOf(only(outputs))).toMatchObject({ width: 60, height: 50 });
            expect(warnings).toEqual([]);
        });

        it('takes out pictures behind a filter that changes nothing', async () => {
            const photo = await noisyPhoto(60, 50);
            const file = await pdfWith(async ({ context }) => {
                context.register(stream(context, photo, { Filter: ['Crypt', 'DCTDecode'] }));
                context.register(stream(context, packed(context), { Filter: ['Crypt', 'FlateDecode'] }));
            });
            const { outputs, warnings } = await images.run([file], options, quiet);
            expect(outputs.map(({ mimeType }) => mimeType)).toEqual(['image/jpeg', 'image/png']);
            expect(outputs[0].bytes).toEqual(photo);
            expect((await pixelsOf(outputs[1].bytes)).data.filter((_, index) => index % 4 !== 3)).toEqual([...colours]);
            expect(warnings).toEqual([]);
        });

        it('still stops when the visitor cancels', async () => {
            const cancel = new AbortController();
            const file = await pdfWith(async ({ context }) => { for (let index = 0; index < 3; index += 1) context.register(stream(context, packed(context), { Filter: 'FlateDecode' })); });
            const onProgress = ({ label }: { label: string }) => { if (label.includes('picture 2')) cancel.abort(); };
            await expect(images.run([file], options, { onProgress, signal: cancel.signal })).rejects.toThrow(/cancelled/);
        });
    });

    it('refuses a locked file instead of saving broken pictures', async () => {
        const doc = await PDFDocument.create();
        doc.addPage().drawImage(await doc.embedJpg(await noisyPhoto(60, 50)));
        doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard', V: 1, R: 2 }));
        await expect(images.run([asFile(await doc.save())], options, quiet)).rejects.toThrow(/protected/);
    });

    it('asks for whole pages when there is no picture', async () => {
        await expect(images.run([asFile(await makePdf(['Words']))], options, quiet)).rejects.toThrow(/has no pictures/);
    });
});
