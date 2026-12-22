import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { dateOrder, parseDate, parseNumber } from '@/lib/cellValues';
import { stripText } from '@/lib/stripText';
import * as excel from '@/service/operations/pdf-to-excel';
import * as markdown from '@/service/operations/pdf-to-markdown';
import * as powerpoint from '@/service/operations/pdf-to-powerpoint';
import * as word from '@/service/operations/pdf-to-word';

import { asFile, only, quiet, textOf } from './helpers';

const unzip = async (bytes: Uint8Array, name: string): Promise<string> => {
    const { default: JSZip } = await import('jszip');
    const file = (await JSZip.loadAsync(bytes)).file(name);
    if (!file) throw new Error(`${name} is missing`);
    return file.async('string');
};

/** A heading, a paragraph over two lines, a list and a ruled table. */
const report = async (): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const page = doc.addPage([595, 842]);
    page.drawText('Yearly report', { x: 60, y: 760, size: 22, font: bold });
    page.drawText('The first line of this paragraph runs over the whole width of the page and is con-', { x: 60, y: 720, size: 11, font });
    page.drawText('tinued on the second line.', { x: 60, y: 706, size: 11, font });
    page.drawText('• Apples', { x: 60, y: 670, size: 11, font });
    page.drawText('• Pears', { x: 60, y: 656, size: 11, font });
    const rows = [['Item', 'Date', 'Price'], ['Paper', '14/02/2026', '$1,250.50'], ['Ink', '03/04/2026', '$80.00']];
    rows.forEach((row, y) => row.forEach((text, x) => {
        page.drawRectangle({ x: 60 + (x * 120), y: 580 - (y * 24), width: 120, height: 24, borderWidth: 1, borderColor: rgb(0, 0, 0) });
        page.drawText(text, { x: 66 + (x * 120), y: 588 - (y * 24), size: 11, font: y === 0 ? bold : font });
    }));
    return doc.save();
};

describe('pdf to markdown', () => {
    it('finds headings, paragraphs, lists and tables', async () => {
        const { outputs } = await markdown.run([asFile(await report())], markdown.DEFAULT_PDF_TO_MARKDOWN_OPTIONS, quiet);
        expect(new TextDecoder().decode(only(outputs))).toBe([
            '# Yearly report', '',
            'The first line of this paragraph runs over the whole width of the page and is continued on the second line.', '',
            '- Apples', '- Pears', '',
            '| Item | Date | Price |', '| --- | --- | --- |', '| Paper | 14/02/2026 | $1,250.50 |', '| Ink | 03/04/2026 | $80.00 |', '',
        ].join('\n'));
    });

    it('asks for OCR when there is no text', async () => {
        const doc = await PDFDocument.create();
        doc.addPage();
        await expect(markdown.run([asFile(await doc.save())], markdown.DEFAULT_PDF_TO_MARKDOWN_OPTIONS, quiet)).rejects.toThrow(/OCR/);
    });
});

describe('pdf to excel', () => {
    it('writes numbers and dates as values', async () => {
        const { outputs } = await excel.run([asFile(await report())], excel.DEFAULT_PDF_TO_EXCEL_OPTIONS, quiet);
        const sheet = await unzip(only(outputs), 'xl/worksheets/sheet1.xml');
        expect(sheet).toContain('<v>1250.5</v>');
        // 14/02 shows that days come first, so 03/04 is the third of April.
        expect(sheet).toContain(`<v>${(Date.UTC(2026, 3, 3) / 86_400_000) + 25_569}</v>`);
        expect(await unzip(only(outputs), 'xl/styles.xml')).toContain('&quot;$&quot;#,##0.00');
    });

    it.each([
        ['1,234.50', 1234.5], ['1.234,50', 1234.5], ['12,34,567.00', 1234567], ['(450.00)', -450], ['-3', -3], ['12.5%', 0.125], ['₹5,700.00', 5700], ['1,000', 1000],
    ])('reads %s', (text, value) => expect(parseNumber(text)?.value).toBeCloseTo(value));

    it.each(['0012', '9876543210', 'A4', '1.2.3', '12/5', '', '12 apples', '1234567890123456'])('leaves %s as text', (text) => expect(parseNumber(text)).toBeNull());

    it('keeps ambiguous dates as text', () => {
        expect(dateOrder(['03/04/2026', '05/06/2026'])).toBeNull();
        expect(parseDate('03/04/2026', null)).toBeNull();
        expect(dateOrder(['03/14/2026'])).toBe('month-first');
    });
});

describe('pdf to word and powerpoint', () => {
    it('writes real headings, lists and tables', async () => {
        const { outputs } = await word.run([asFile(await report())], word.DEFAULT_PDF_TO_WORD_OPTIONS, quiet);
        const xml = await unzip(only(outputs), 'word/document.xml');
        expect(xml).toContain('w:val="Heading1"');
        expect(xml).toContain('<w:tbl>');
        expect(xml).toContain('<w:numPr>');
        expect(xml.replace(/<[^>]+>/g, '')).toContain('and is continued on the second line.');
    });

    it('writes one slide with real text per page', async () => {
        const { outputs } = await powerpoint.run([asFile(await report())], powerpoint.DEFAULT_PDF_TO_POWERPOINT_OPTIONS, quiet);
        expect(await unzip(only(outputs), 'ppt/slides/slide1.xml')).toContain('Yearly report');
    });
});

describe('stripText', () => {
    it('removes text, or only the text that is not kept', async () => {
        const doc = await PDFDocument.load(await report());
        stripText(doc, doc.getPage(0), (_x, y) => y > 750);
        expect(await textOf(await doc.save())).toEqual(['Yearly report']);
    });
});
