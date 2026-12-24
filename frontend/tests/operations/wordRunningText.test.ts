import { readFileSync } from 'node:fs';

import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { fontkit } from '@/lib/fontkit';
import * as word from '@/service/operations/pdf-to-word';

import { asFile, only, quiet } from './helpers';

/** Text with its place from the left and its size. */
type Item = [text: string, x?: number, size?: number];

interface PrintedPage { header?: Item[]; title?: string; footer?: Item[] }

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
/** Every page begins and ends in the middle of a sentence, so a line that lands in between shows. */
const bodyOf = (index: number) => `and so the text of sheet ${LETTERS[index]} runs on to`;
const bodies = (count: number, from = 0) => Array.from({ length: count }, (_, index) => bodyOf(index + from));
const pagesOf = (count: number, make: (index: number) => PrintedPage) => Array.from({ length: count }, (_, index) => make(index));

const printed = async (pages: PrintedPage[], bodySize = 11): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    // Helvetica has no Greek or Russian letters.
    const isLatin = !/[\u0100-\u1fff]/.test(JSON.stringify(pages));
    const font = await doc.embedFont(isLatin ? StandardFonts.Helvetica : readFileSync('public/fonts/NotoSans-Regular.ttf'));
    pages.forEach(({ header = [], title, footer = [] }, index) => {
        const page = doc.addPage([595, 842]);
        header.forEach(([text, x = 60, size = 10]) => page.drawText(text, { x, y: 795, size, font }));
        if (title) page.drawText(title, { x: 60, y: 650, size: 18, font });
        page.drawText(bodyOf(index), { x: 60, y: 600, size: bodySize, font });
        footer.forEach(([text, x = 60, size = 10]) => page.drawText(text, { x, y: 30, size, font }));
    });
    return doc.save();
};

/** The body, headers and footers of the Word file. {n} is the page number that Word fills in, # marks a heading. */
const convert = async (pages: PrintedPage[], options: Partial<word.PdfToWordOptions> = {}, bodySize?: number) => {
    const { outputs } = await word.run([asFile(await printed(pages, bodySize))], { ...word.DEFAULT_PDF_TO_WORD_OPTIONS, layout: 'flow', ...options }, quiet);
    const zip = await JSZip.loadAsync(only(outputs));
    const read = (name: string) => zip.file(`word/${name}`)!.async('string');
    const [document, relations] = [await read('document.xml'), await read('_rels/document.xml.rels')];
    const linesOf = (xml: string) => xml.replace(/<w:instrText[^>]*>PAGE<\/w:instrText>/g, '{n}').split('</w:p>')
        .map((paragraph) => `${/<w:pStyle w:val="Heading(\d)"/.exec(paragraph)?.[1].replace(/\d/, (level) => `${'#'.repeat(Number(level))} `) ?? ''}${paragraph.replace(/<[^>]+>/g, '')}`)
        .filter((line) => line.trim());
    const part = async (kind: 'header' | 'footer', type: 'default' | 'even' | 'first') => {
        const id = new RegExp(`<w:${kind}Reference (?=[^>]*w:type="${type}")[^>]*r:id="([^"]+)"`).exec(document)?.[1];
        const target = id && new RegExp(`<Relationship (?=[^>]*Id="${id}")[^>]*Target="([^"]+)"`).exec(relations)?.[1];
        return target ? linesOf(await read(target)).join('\n') : undefined;
    };
    return {
        body: linesOf(document),
        start: /<w:pgNumType [^>]*w:start="(-?\d+)"/.exec(document)?.[1],
        /** On all pages, or on odd pages when there is another one for even pages; then on even pages and on the first page. */
        headers: [await part('header', 'default'), await part('header', 'even'), await part('header', 'first')],
        footers: [await part('footer', 'default'), await part('footer', 'even'), await part('footer', 'first')],
    };
};

const NOTHING = [undefined, undefined, undefined];
const CORNER = 510;

describe('page numbers next to words', () => {
    it.each([
        'Page No. 1', 'Pg. No. 1 of 6', 'Page-1', 'Page: 1', 'Page | 1', '1 | Page', 'P1', 'Slide 1', 'Sida 1 (6)', 'Halaman 1 dari 6', 'Страница 1 из 6', 'Σελίδα 1 από 6', 'Trang 1 trên 6',
        'Winter Ltd | 1 | Confidential',
    ])('counts "%s"', async (text) => {
        const pages = pagesOf(6, (index) => ({ footer: [[text.replace('1', String(index + 1))]] }));
        expect(await convert(pages)).toEqual({ body: bodies(6), start: undefined, headers: NOTHING, footers: [text.replace('1', '{n}'), undefined, undefined] });
    });

    it.each([3, 8])('counts "Page No. 1" in a file of %i pages', async (count) => {
        const pages = pagesOf(count, (index) => ({ footer: [[`Page No. ${index + 1}`]] }));
        expect(await convert(pages)).toMatchObject({ body: bodies(count), footers: ['Page No. {n}', undefined, undefined] });
    });

    it.each<[string, number[]]>([
        ['when a page was deleted', [1, 2, 3, 5, 6, 7, 8]],
        ['when a page has no number', [1, 2, 3, 0, 4, 5, 6, 7]],
        ['when two files were joined', [1, 2, 3, 4, 5, 1, 2, 3, 4]],
    ])('goes on %s', async (_name, printedNumbers) => {
        const pages = printedNumbers.map((number): PrintedPage => ({ footer: number ? [[`Winter Ltd | ${number}`]] : [] }));
        expect(await convert(pages)).toMatchObject({ body: bodies(pages.length), start: undefined, footers: ['Winter Ltd | {n}', undefined, undefined] });
    });

    it('takes a header that is larger than small text', async () => {
        const pages = pagesOf(6, (index) => ({ header: [[`Winter Ltd | ${index + 1}`, 60, 11]] }));
        expect(await convert(pages, {}, 9)).toMatchObject({ body: bodies(6), headers: ['Winter Ltd | {n}', undefined, undefined] });
    });
});

describe('page numbers of a part of a longer file', () => {
    it.each<[string, number, (number: number) => string, string]>([
        ['Seite 15 von 40', 15, (number) => `Seite ${number} von 40`, 'Seite {n} von 40'],
        ['Company handbook | Page 21', 21, (number) => `Company handbook | Page ${number}`, 'Company handbook | Page {n}'],
        ['Handbook S. 21', 21, (number) => `Handbook S. ${number}`, 'Handbook S. {n}'],
        ['Informe anual, Página 21 de 90', 21, (number) => `Informe anual, Página ${number} de 90`, 'Informe anual, Página {n} de 90'],
        ['The Long Winter 21/90', 21, (number) => `The Long Winter ${number}/90`, 'The Long Winter {n}/90'],
        ['The Long Winter 21', 21, (number) => `The Long Winter ${number}`, 'The Long Winter {n}'],
        ['Page | 21', 21, (number) => `Page | ${number}`, 'Page | {n}'],
        ['21 | Page', 21, (number) => `${number} | Page`, '{n} | Page'],
        ['Page: 21', 21, (number) => `Page: ${number}`, 'Page: {n}'],
        ['Slide 21', 21, (number) => `Slide ${number}`, 'Slide {n}'],
    ])('goes on counting from "%s"', async (_name, start, print, wanted) => {
        const pages = pagesOf(8, (index) => ({ footer: [[print(start + index)]] }));
        expect(await convert(pages)).toEqual({ body: bodies(8), start: String(start), headers: NOTHING, footers: [wanted, undefined, undefined] });
    });

    it('goes on counting in the headers of a journal', async () => {
        const pages = pagesOf(8, (index) => ({ header: [[index % 2 === 0 ? `Journal of Winter Studies 58 (2024) ${113 + index}` : `${113 + index} J. Smith and P. Jones`]] }));
        expect(await convert(pages)).toEqual({
            body: bodies(8), start: '113', footers: NOTHING, headers: ['Journal of Winter Studies 58 (2024) {n}', '{n} J. Smith and P. Jones', undefined],
        });
    });

    it.each<[string, (index: number) => string]>([
        ['Invoice 1001', (index) => `Invoice ${1001 + index}`],
        ['Invoice 12', (index) => `Invoice ${12 + index}`],
        ['Delivery note 1001', (index) => `Delivery note ${1001 + index}`],
        ['Order of the kitchen No. 31', (index) => `Order of the kitchen No. ${31 + index}`],
        ['Rechnung 17/2024', (index) => `Rechnung ${17 + index}/2024`],
        ['Certificate of the winter school INV-301', (index) => `Certificate of the winter school INV-${301 + index}`],
        ['Report of 3 March 2024', (index) => `Report of the kitchen, ${3 + index} March 2024`],
        ['Winter Ltd - Invoice number 1001', (index) => `Winter Ltd - Invoice number ${1001 + index}`],
        ['Statement of accounts for the year 2019', (index) => `Statement of accounts for the year ${2019 + index}`],
    ])('leaves the number of a document in the text, such as "%s"', async (_name, print) => {
        const pages = pagesOf(6, (index) => ({ header: [[print(index)]] }));
        const body = bodies(6).flatMap((text, index) => [print(index), text]);
        expect(await convert(pages)).toEqual({ body, start: undefined, headers: NOTHING, footers: NOTHING });
        // It is the same when the pages have a number as well, or when every document has only one page.
        for (const [footer, wanted] of [[(index: number) => `Page ${index + 1} of 6`, 'Page {n} of 6'], [() => 'Page 1 of 1', 'Page 1 of 1']] as const) {
            expect(await convert(pages.map((page, index) => ({ ...page, footer: [[footer(index)]] })))).toEqual({ body, start: undefined, headers: NOTHING, footers: [wanted, undefined, undefined] });
        }
    });

    it('leaves a number with many digits as it is', async () => {
        const pages = pagesOf(5, (index) => ({ header: [['Parcel 00340434161094042557']], footer: [[`Page ${index + 1} of 5`]] }));
        expect(await convert(pages)).toMatchObject({ body: bodies(5), headers: ['Parcel 00340434161094042557', undefined, undefined], footers: ['Page {n} of 5', undefined, undefined] });
    });

    it('goes on counting in a letter of two pages', async () => {
        const pages = pagesOf(2, (index) => ({ footer: [[`Seite ${index + 1} von 2`]] }));
        expect(await convert(pages)).toMatchObject({ body: bodies(2), footers: ['Seite {n} von 2', undefined, undefined] });
    });

    it('leaves lines at the edge of a few pages in the text', async () => {
        const print = ['Question 1', 'Question 2', 'Total   3', 'Answers', 'Answers'];
        const short = pagesOf(2, (index) => ({ header: [[print[index]]] }));
        expect(await convert(short)).toMatchObject({ body: ['Question 1', bodyOf(0), 'Question 2', bodyOf(1)], headers: NOTHING });
        expect(await convert([{ header: [['Exercise'], ['1', CORNER]] }])).toMatchObject({ body: ['Exercise 1', bodyOf(0)], headers: NOTHING });
        const long = pagesOf(12, (index) => ({ header: print[index] ? [[print[index]]] : [] }));
        expect(await convert(long)).toMatchObject({ body: bodies(12).flatMap((text, index) => [...(print[index] ? [print[index].replace(/ +/, ' ')] : []), text]), headers: NOTHING });
    });

    it.each<[string, number, number[], 'header' | 'footer']>([
        ['Notes', 20, [4, 9, 14, 19], 'header'],
        ['Name of the applicant', 14, [10, 11, 12, 13], 'header'],
        ['A. Yes, I did.', 12, [2, 5, 9], 'footer'],
    ])('leaves lines in the text that some pages have in common, such as "%s"', async (line, count, on, area) => {
        const pages = pagesOf(count, (index): PrintedPage => ({
            [area]: on.includes(index) ? [[line, 60, 11]] : [], [area === 'header' ? 'footer' : 'header']: [[`Page ${index + 1} of ${count}`]],
        }));
        const { body } = await convert(pages);
        expect(body).toEqual(bodies(count).flatMap((text, index) => (!on.includes(index) ? [text] : area === 'header' ? [line, text] : [text, line])));
    });

    it('leaves numbers in the text that do not count through the whole file', async () => {
        const weeks = [1, 1, 2, 3, 3, 4];
        const pages = weeks.map((week): PrintedPage => ({ header: [[`Plan of week ${week}`]] }));
        const { body, headers } = await convert(pages);
        expect(body.filter((line) => line.startsWith('Plan'))).toEqual(['Plan of week 1', 'Plan of week 2', 'Plan of week 3', 'Plan of week 4']);
        expect(headers).toEqual(NOTHING);
    });
});

describe('headers that change from chapter to chapter', () => {
    const chapter = (index: number) => 1 + Math.floor(index / 8);

    it('puts the title of a chapter into the text once, without the page number, and keeps the number in the header', async () => {
        const pages = pagesOf(24, (index) => ({ header: index % 2 === 0 ? [[`Chapter ${chapter(index)}`], [String(index + 1), CORNER]] : [[String(index + 1)], ['The Long Winter', 250]] }));
        expect(await convert(pages)).toEqual({
            body: ['Chapter 1', ...bodies(8), 'Chapter 2', ...bodies(8, 8), 'Chapter 3', ...bodies(8, 16)],
            start: undefined, headers: ['{n}', '{n} The Long Winter', undefined], footers: NOTHING,
        });
    });

    it('does the same when the number stands in one string with the title', async () => {
        const pages = pagesOf(24, (index) => ({ header: [[index % 2 === 0 ? `Chapter ${chapter(index)} | Page ${index + 31}` : `${index + 31} | The Long Winter`]] }));
        expect(await convert(pages)).toEqual({
            body: ['Chapter 1', ...bodies(8), 'Chapter 2', ...bodies(8, 8), 'Chapter 3', ...bodies(8, 16)],
            start: '31', headers: ['Page {n}', '{n} | The Long Winter', undefined], footers: NOTHING,
        });
    });

    it('keeps the number on both sides when both have titles that change', async () => {
        const pages = pagesOf(24, (index) => ({ header: index % 2 === 0 ? [[`Section ${chapter(index)}`], [String(index + 1), CORNER]] : [[String(index + 1)], [`Part ${chapter(index)}`, 250]] }));
        const { body, headers } = await convert(pages);
        expect(headers).toEqual(['{n}', '{n}', undefined]);
        expect(body).toEqual([1, 2, 3].flatMap((number) => {
            const [first, ...others] = bodies(8, (number - 1) * 8);
            return [`Section ${number}`, first, `Part ${number}`, ...others];
        }));
    });

    it.each<[string, (number: number, title: string) => Item[]]>([
        ['in the corner', (number, title) => [[title], [String(number), CORNER]]],
        ['in one string', (number, title) => [[`${title} ${number}`]]],
    ])('knows the headers of short chapters by the number (%s)', async (_name, print) => {
        const titles = ['Introduction', 'Methods', 'Results', 'Discussion'];
        const pages = pagesOf(24, (index) => ({ header: index % 2 === 0 ? print(index + 101, titles[Math.floor(index / 6)]) : [[String(index + 101)], ['The Long Winter', 250]] }));
        expect(await convert(pages)).toEqual({
            body: titles.flatMap((title, index) => [title, ...bodies(6, index * 6)]), start: '101', headers: ['{n}', '{n} The Long Winter', undefined], footers: NOTHING,
        });
    });

    it('leaves out the headers of short chapters whose titles are headings of the text', async () => {
        const titles = ['1 Introduction', '2 Methods', '3 Results', '4 Discussion'];
        const pages = pagesOf(24, (index): PrintedPage => {
            const title = titles[Math.floor(index / 6)];
            return { ...(index % 6 === 0 ? { title } : { header: [[title.toUpperCase().replace(' ', '. ')]] }), footer: [[String(index + 1), 290]] };
        });
        expect(await convert(pages)).toMatchObject({ body: titles.flatMap((title, index) => [`# ${title}`, ...bodies(6, index * 6)]), headers: NOTHING, footers: ['{n}', undefined, undefined] });
    });

    it('leaves a title out that is a heading of the text already', async () => {
        const pages = pagesOf(16, (index): PrintedPage => ({
            ...(index % 8 === 0 ? { title: `Chapter ${chapter(index)}` } : { header: [index % 2 === 0 ? [`CHAPTER ${chapter(index)}`] : ['The Long Winter']] }), footer: [[String(index + 1), 290]],
        }));
        expect(await convert(pages)).toMatchObject({ body: ['# Chapter 1', ...bodies(8), '# Chapter 2', ...bodies(8, 8)], headers: ['', 'The Long Winter', undefined] });
    });

    it('keeps a word at the top of a page that is a heading in many places', async () => {
        const pages = pagesOf(12, (index): PrintedPage => ({ ...(index === 6 || index === 7 ? { header: [['Solution']] } : {}), title: 'Solution', footer: [[String(index + 1), 290]] }));
        expect((await convert(pages)).body).toEqual(bodies(12).flatMap((text, index) => [...(index === 6 || index === 7 ? ['Solution'] : []), '# Solution', text]));
    });

    it('leaves a title out that stands in the contents and above its chapter', async () => {
        const pages = pagesOf(24, (index): PrintedPage => ({ ...(index === 0 || index === 8 ? { title: 'Results' } : index > 8 && index < 13 ? { header: [['Results']] } : {}), footer: [[String(index + 1), 290]] }));
        expect((await convert(pages)).body).toEqual(bodies(24).flatMap((text, index) => [...(index === 0 || index === 8 ? ['# Results'] : []), text]));
    });

    it('does not repeat a title after a page without a header', async () => {
        const pages = pagesOf(12, (index): PrintedPage => (index === 4 ? {} : { header: [index % 2 === 0 ? [`Chapter ${index < 8 ? 1 : 2}`] : ['The Long Winter']] }));
        expect((await convert(pages)).body).toEqual(['Chapter 1', ...bodies(8), 'Chapter 2', ...bodies(4, 8)]);
    });
});

describe('headings at the top of the page', () => {
    const footer = (index: number, count: number): Item[] => [[`Page ${index + 1} of ${count}`]];

    it.each<[string, number, (index: number) => string]>([
        ['Day 1', 4, (index) => `Day ${index + 1}`],
        ['Exercise 1', 6, (index) => `Exercise ${index + 1}`],
        ['2019', 5, (index) => String(2019 + index)],
        ['1', 4, (index) => String(index + 1)],
    ])('stay in the text of their page, such as "%s"', async (_name, count, print) => {
        const pages = pagesOf(count, (index) => ({ header: [[print(index), 60, 20]], footer: footer(index, count) }));
        expect(await convert(pages)).toEqual({
            body: bodies(count).flatMap((text, index) => [`# ${print(index)}`, text]), start: undefined, headers: NOTHING, footers: [`Page {n} of ${count}`, undefined, undefined],
        });
        const { headers, footers } = await convert(pages, { layout: 'pages' });
        expect([headers[0], footers[0]].join()).toContain(`Page {n} of ${count}`);
    });

    it.each<[string, (index: number) => string]>([['Exercise 1', (index) => `Exercise ${index + 1}`], ['2019', (index) => String(2019 + index)]])('stay there when the pages have no number, such as "%s"', async (_name, print) => {
        const { body, headers } = await convert(pagesOf(5, (index) => ({ header: [[print(index), 60, 20]] })));
        expect(body).toEqual(bodies(5).flatMap((text, index) => [`# ${print(index)}`, text]));
        expect(headers).toEqual(NOTHING);
    });

    it('stay there without the page number that stands next to them', async () => {
        const pages = pagesOf(5, (index) => ({ header: [[`Day ${index + 1}`, 60, 20], [String(index + 1), CORNER, 9]] }));
        expect(await convert(pages)).toEqual({ body: bodies(5).flatMap((text, index) => [`# Day ${index + 1}`, text]), start: undefined, headers: ['{n}', undefined, undefined], footers: NOTHING });
    });

    it('stay there in the size of the text as well when another line has the page number', async () => {
        const pages = pagesOf(4, (index) => ({ header: [[`Day ${index + 1}`, 60, 11]], footer: footer(index, 4) }));
        expect(await convert(pages)).toMatchObject({ body: bodies(4).flatMap((text, index) => [`Day ${index + 1}`, text]), headers: NOTHING, footers: ['Page {n} of 4', undefined, undefined] });
    });

    it('move to the header when they are the same on every page', async () => {
        const pages = pagesOf(6, (index) => ({ header: [['Winter Ltd', 60, 20]], footer: footer(index, 6) }));
        expect(await convert(pages)).toMatchObject({ body: bodies(6), headers: ['Winter Ltd', undefined, undefined], footers: ['Page {n} of 6', undefined, undefined] });
    });

    it('stay on every page when they alternate', async () => {
        const print = ['Worksheet', 'Answers'];
        const pages = pagesOf(6, (index) => ({ header: [[print[index % 2], 60, 20]], footer: footer(index, 6) }));
        expect(await convert(pages)).toMatchObject({ body: bodies(6).flatMap((text, index) => [`# ${print[index % 2]}`, text]), headers: NOTHING });
    });

    it('stay on every page when a page before them has the same headings', async () => {
        const pages = pagesOf(6, (index): PrintedPage => ({ ...(index < 2 ? { title: `Day ${index + 1}` } : { header: [[`Day ${index - 1}`, 60, 20]] }), footer: footer(index, 6) }));
        const { body } = await convert(pages);
        expect(body.filter((line) => line.startsWith('#')).map((line) => line.replace(/^#+ /, ''))).toEqual(['Day 1', 'Day 2', 'Day 1', 'Day 2', 'Day 3', 'Day 4']);
    });

    it('do not include a page number in large type', async () => {
        const top = await convert(pagesOf(6, (index) => ({ header: [[String(index + 1), CORNER, 14]] })));
        expect(top).toMatchObject({ body: bodies(6), headers: ['{n}', undefined, undefined] });
        const words = await convert(pagesOf(6, (index) => ({ header: [[`Seite ${index + 31}`, 60, 14]] })));
        expect(words).toMatchObject({ body: bodies(6), start: '31', headers: ['Seite {n}', undefined, undefined] });
    });
});

describe('two numbers on every page', () => {
    it('takes the one with a page word, and keeps the words of the other header', async () => {
        const pages = pagesOf(8, (index) => ({
            header: [[index % 2 === 0 ? `Journal of Winter Studies 58 (2024) ${113 + index}` : `${113 + index} J. Smith and P. Jones`]], footer: [[`Page ${index + 1} of 8`]],
        }));
        expect(await convert(pages)).toEqual({
            body: bodies(8), start: undefined, headers: ['Journal of Winter Studies 58 (2024)', 'J. Smith and P. Jones', undefined], footers: ['Page {n} of 8', 'Page {n} of 8', undefined],
        });
    });

    it.each<[string, Item[]]>([['in one string', [['Invoice 1001']]], ['in the corner', [['Invoice'], ['1001', CORNER]]]])('keeps the number of an invoice in the text (%s)', async (_name, items) => {
        const pages = pagesOf(6, (index) => ({ header: items.map(([text, x]): Item => [text.replace('1001', String(1001 + index)), x]), footer: [[`Page ${index + 1} of 6`]] }));
        expect(await convert(pages)).toMatchObject({ body: bodies(6).flatMap((text, index) => [`Invoice ${1001 + index}`, text]), headers: NOTHING, footers: ['Page {n} of 6', undefined, undefined] });
    });

    it('does not lose labels of charts that happen to count on', async () => {
        const pages = pagesOf(8, (index) => ({ header: index === 2 || index === 3 ? [[String(18 + index), 300]] : [], footer: [[`Page ${index + 1} of 8`]] }));
        expect((await convert(pages)).body).toEqual([...bodies(2), '20', bodyOf(2), '21', ...bodies(5, 3)]);
    });
});
