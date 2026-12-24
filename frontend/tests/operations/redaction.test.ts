import { readFile } from 'node:fs/promises';

import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, StandardFonts, degrees, type PDFFont, type PDFObject, type PDFPage } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';

import { encodeCanvas, get2d } from '@/lib/canvas';
import { ENGINES } from '@/lib/engineAssets';
import { findText } from '@/lib/findText';
import { fontkit } from '@/lib/fontkit';
import { addInvisibleWords } from '@/lib/invisibleText';
import { openPdfjs, renderPdfjsPage } from '@/lib/pdfjs';
import * as ocr from '@/service/operations/ocr';
import * as redact from '@/service/operations/redact';
import { pageLayoutsOf } from '@/service/operations/shared';

import { asFile, only, quiet, textOf } from './helpers';

const SCALE = 3;
const [WIDTH, HEIGHT] = [460, 90];

/** A line whose secret is known: `before` and `after` stay, `name` has to go. */
interface Line {
    before: string;
    name: string;
    after: string;
    font?: StandardFonts | 'hebrew' | 'latin';
    /** Commands before the text, such as "0.9 Tc" for letter spacing. */
    state?: string;
    /** Turns the page. The text is turned with it, so it reads as usual. */
    rotate?: 0 | 90 | 270;
    /** Where the text starts, when it is not the usual place: a text matrix. */
    place?: string;
    userUnit?: number;
    vertical?: boolean;
    /** The words around the name are not kept as text. */
    noText?: boolean;
}

const PLACES = { 0: `1 0 0 1 20 ${HEIGHT - 30}`, 90: '0 1 -1 0 30 20', 270: `0 -1 1 0 ${HEIGHT - 30} ${WIDTH - 20}` };

/**
 * One page for each line. In one piece it is the file to redact. With `red` the same line comes in three pieces with
 * the name in red, which shows what ink belongs to the name, without any measuring.
 */
const linesPdf = async (lines: Line[], red = false): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const fonts = new Map<string, PDFFont>();
    for (const { before, name, after, font: face = StandardFonts.Helvetica, state = '', rotate = 0, place = PLACES[rotate], userUnit, vertical } of lines) {
        const file = { hebrew: `public${ENGINES.fonts}/hebrew.ttf`, latin: 'public/fonts/NotoSans-Regular.ttf' }[face as string];
        const font = fonts.get(face) ?? await doc.embedFont(file ? await readFile(file) : face);
        fonts.set(face, font);
        const page = doc.addPage(rotate === 0 ? [WIDTH, HEIGHT] : [HEIGHT, WIDTH]);
        page.setRotation(degrees(rotate));
        if (userUnit) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(userUnit));
        // Letter by letter, so that the font does not change their order.
        const show = (text: string) => `<${Array.from(text, (letter) => font.encodeText(letter).asString()).join('')}> Tj`;
        const text = red ? `${show(before)} 1 0 0 rg ${show(name)} 0 g ${show(after)}` : show(before + name + after);
        if (vertical) {
            // Written now, or saving would write the font again.
            await font.embed();
            doc.context.lookup(font.ref, PDFDict).set(PDFName.of('Encoding'), PDFName.of('Identity-V'));
        }
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(`BT ${state} ${page.node.newFontDictionary('F', font.ref)} 11 Tf ${place} Tm ${text} ET`)));
    }
    return doc.save();
};

/** Pages from commands in which NAME{ and } stand around the secret. */
const drawnPdf = async (contents: string[], red = false, form: boolean | 'group' = false): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const content of contents) {
        const page = doc.addPage([WIDTH, HEIGHT]);
        const body = content.replaceAll('NAME{', red ? '1 0 0 rg ' : '').replaceAll('}', red ? ' 0 g' : '');
        const resources = doc.context.obj({ Font: { F: font.ref } });
        page.node.set(PDFName.of('Resources'), resources);
        if (form) {
            const ref = doc.context.register(doc.context.flateStream(body, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, WIDTH, HEIGHT], Matrix: [0.9, 0, 0, 0.9, 12, 3], Resources: resources, ...(form === 'group' ? { Group: { S: 'Transparency', CS: 'DeviceRGB' } } : {}) }));
            page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { X: ref } }));
        }
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(form ? 'q 1.1 0 0 1.1 -8 -4 cm /X Do Q' : body)));
    }
    return doc.save();
};

/** Every page as a picture. */
const picturesOf = async (bytes: Uint8Array) => {
    const doc = await openPdfjs(bytes);
    const images: ImageData[] = [];
    for (let page = 1; page <= doc.numPages; page += 1) {
        const { canvas } = await renderPdfjsPage(await doc.getPage(page), { scale: SCALE });
        images.push(get2d(canvas).getImageData(0, 0, canvas.width, canvas.height));
    }
    await doc.destroy();
    return images;
};

/** Where the name has ink on each page, as places in the picture and as fractions of the page. */
const inkOf = async (red: Uint8Array) => (await picturesOf(red)).map(({ data, width, height }, page) => {
    const ink: number[] = [];
    const [xs, ys]: number[][] = [[], []];
    for (let at = 0; at < width * height; at += 1) {
        if (data[at * 4] - data[(at * 4) + 1] < 8) continue;
        ink.push(at);
        xs.push(at % width);
        ys.push(Math.floor(at / width));
    }
    const [left, top, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1];
    return { ink, area: { page, x: left / width, y: top / height, width: (right - left) / width, height: (bottom - top) / height } };
});

/** Share of the ink on each page that is not black in the redacted file. */
const readable = async (bytes: Uint8Array, red: Uint8Array): Promise<number[]> => {
    const pictures = await picturesOf(bytes);
    return (await inkOf(red)).map(({ ink }, page) => {
        const { data } = pictures[page];
        expect(ink.length).toBeGreaterThan(100);
        return ink.filter((at) => Math.max(data[at * 4], data[(at * 4) + 1], data[(at * 4) + 2]) > 60).length / ink.length;
    });
};

const redactWith = async (bytes: Uint8Array, options: Partial<redact.RedactOptions>) => only((await redact.run([asFile(bytes)], { ...redact.DEFAULT_REDACT_OPTIONS, ...options }, quiet)).outputs);

const wordsOf = (text: string) => text.split(/[\s;]+/).filter(Boolean);

/** Nothing of the names is left to see or to copy, and the words around them are. */
const expectGone = async (bytes: Uint8Array, lines: Line[]) => {
    const [seen, texts] = [await readable(bytes, await linesPdf(lines, true)), await textOf(bytes)];
    for (const [page, line] of lines.entries()) {
        const label = JSON.stringify(line);
        expect(seen[page], `ink left of ${label}`).toBe(0);
        const left = wordsOf(texts[page]);
        for (const word of wordsOf(line.name)) expect(left, label).not.toContain(word);
        if (!line.noText) expect(left, label).toEqual(wordsOf(`${line.before} ${line.after}`));
    }
};

const NAMES: [string, string, string][] = [
    ['WHEREAS THE COMMITTEE HAS APPOINTED ', 'Bill Little', ' as its clerk'],
    ['GAMMA MOHAWK WOMAN ', 'Jill Tilli', ' OWNS MOWWM'],
    ['little illicit bills still fill it; ', 'WAGNER MOHAMMED', ' will sit'],
];
const inEach = (more: Partial<Line>): Line[] => NAMES.map(([before, name, after]) => ({ before, name, after, ...more }));

const LINES: Line[] = [
    ...[StandardFonts.Helvetica, StandardFonts.TimesRoman, StandardFonts.HelveticaBold].flatMap((font) => inEach({ font })),
    ...['0.9 Tc', '5 Tw', '62 Tz', '-0.35 Tc 3 Tw 115 Tz'].flatMap((state) => inEach({ state })),
    ...([90, 270] as const).flatMap((rotate) => inEach({ rotate, font: StandardFonts.TimesRoman })),
    // Letters of these fonts reach over their own width.
    { before: 'Paid to ', name: 'Judy Wolff', after: ' at noon', font: StandardFonts.TimesRomanItalic },
    { before: 'Paid to ', name: 'HENRY', after: ' at noon', font: StandardFonts.HelveticaBoldOblique },
    // Leaning a little, as in a scan with text.
    ...inEach({ place: '0.9994 0.0349 -0.0349 0.9994 20 40' }),
    // Up the side of the page. Turned text only stays in the picture.
    ...NAMES.map(([, name]) => ({ before: 'WM ', name, after: ' i', place: '0 0.55 -0.55 0 200 8', noText: true })),
];
const TERMS = [...new Set(LINES.map(({ name }) => name))];

describe('redact: positions inside a line', () => {
    it('covers all of a name that was searched for', async () => {
        await expectGone(await redactWith(await linesPdf(LINES), { terms: TERMS }), LINES);
    }, 180_000);

    it('takes the words under a box drawn by hand out of the text', async () => {
        const areas = (await inkOf(await linesPdf(LINES, true))).map(({ area }) => area);
        await expectGone(await redactWith(await linesPdf(LINES), { areas: { 0: areas } }), LINES);
    }, 180_000);

    it('follows kerning, line commands, flipped pages and forms', async () => {
        const contents = [
            'BT /F 11 Tf 20 60 Td [(WHEREAS MMW ) -400 (iii )] TJ NAME{[(Bi) 60 (ll) -90 ( Lit) 45 (tle)] TJ} (  as clerk) Tj ET',
            'BT /F 11 Tf 14 TL 20 70 Td (MOHAWK WOMAN) Tj T* (GAMMA ) Tj NAME{(Bill Little) Tj} ( ends) Tj (WWMM illi) \' ET',
            'q 1 0 0 -1 0 90 cm BT /F 11 Tf 1 0 0 -1 20 40 Tm (WHEREAS MMW ) Tj NAME{(Bill Little) Tj} ( as clerk) Tj ET Q',
            'BT /F -11 Tf -1 0 0 -1 20 40 Tm (WHEREAS MMW ) Tj NAME{(Bill Little) Tj} ( as clerk) Tj ET',
        ];
        for (const form of [false, true, 'group'] as const) {
            const red = await drawnPdf(contents, true, form);
            for (const options of [{ terms: ['Bill Little'] }, { areas: { 0: (await inkOf(red)).map(({ area }) => area) } }]) {
                const bytes = await redactWith(await drawnPdf(contents, false, form), options);
                expect(await readable(bytes, red), String(form)).toEqual(contents.map(() => 0));
                expect((await textOf(bytes)).join(' '), String(form)).not.toMatch(/Bill|Little/);
            }
        }
    }, 120_000);

    it('covers letters that are drawings, also when their font stands on its head', async () => {
        const make = async (red: boolean, matrix: number[], size: number) => {
            const doc = await PDFDocument.create();
            const letter = (width: number) => doc.context.register(doc.context.stream(`10 0 0 -14 10 0 d1 0 -14 ${width} 14 re f`));
            const font = doc.context.register(doc.context.obj({
                Type: 'Font', Subtype: 'Type3', FontBBox: [0, -14, 10, 0], FontMatrix: matrix, FirstChar: 65, LastChar: 67, Widths: [10, 10, 10],
                CharProcs: { A: letter(8), B: letter(6), C: letter(4) }, Encoding: { Type: 'Encoding', Differences: [65, 'A', 'B', 'C'] }, Resources: {},
            }));
            const page = doc.addPage([WIDTH, HEIGHT]);
            page.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F: font } }));
            page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(`BT /F ${size} Tf 20 40 Td (CAB) Tj ${15 * matrix[0] * size} 0 Td ${3 * 10 * matrix[0] * size} 0 Td ${red ? '1 0 0 rg' : ''} (BABA) Tj ET`)));
            return doc.save();
        };
        for (const [matrix, size] of [[[1, 0, 0, -1, 0, 0], 1], [[0.1, 0, 0, -0.1, 0, 0], 10]] as const)
            expect(await readable(await redactWith(await make(false, [...matrix], size), { terms: ['BABA'] }), await make(true, [...matrix], size))).toEqual([0]);
    }, 60_000);

    it('saves a page with tiny text', async () => {
        const contents = ['BT /F 0.6 Tf 0.75 TL 20 60 Td (For the year) Tj T* (Paid to ) Tj NAME{(Bill Little) Tj} ( as clerk) Tj T* (On the first) Tj ET'];
        const bytes = await redactWith(await drawnPdf(contents), { terms: ['Bill Little'] });
        expect(wordsOf((await textOf(bytes))[0])).toEqual(['For', 'the', 'year', 'Paid', 'to', 'as', 'clerk', 'On', 'the', 'first']);
    }, 60_000);

    it('leaves the lines above and below alone', async () => {
        const contents = ['BT /F 11 Tf 12.65 TL 20 70 Td (Glyphs jump quickly) Tj T* (Says ) Tj NAME{(Bill Little) Tj} ( again) Tj T* (ÅÉ Typing goes by) Tj ET'];
        const bytes = await redactWith(await drawnPdf(contents), { terms: ['Bill Little'] });
        expect(await readable(bytes, await drawnPdf(contents, true))).toEqual([0]);
        expect(wordsOf((await textOf(bytes))[0])).toEqual(['Glyphs', 'jump', 'quickly', 'Says', 'again', 'ÅÉ', 'Typing', 'goes', 'by']);
    }, 60_000);

    it('finds a name in widely spaced letters', async () => {
        const lines = inEach({ state: '80 Tz 2 Tc', noText: true });
        const bytes = await redactWith(await linesPdf(lines), { terms: TERMS });
        await expectGone(bytes, lines);
        expect((await textOf(bytes)).map((text) => text.replace(/\s/g, ''))).toEqual(NAMES.map(([before, , after]) => `${before}${after}`.replace(/\s/g, '')));
    }, 60_000);

    it('covers Hebrew, and the whole line where the order of its letters is not clear', async () => {
        const turned = (text: string) => [...text].reverse().join('');
        // The way a file stores it: from left to right.
        const lines: Line[] = [
            { before: `12.5 ${turned('בתל אביב')} `, name: turned('ישראל כהן'), after: ` ${turned('מר')}`, font: 'hebrew', noText: true },
            { before: `055 123 4567 ${turned('טלפון')} `, name: turned('ישראל כהן'), after: ` ${turned('מר')}`, font: 'hebrew', noText: true },
        ];
        const bytes = await redactWith(await linesPdf(lines), { terms: ['ישראל כהן'] });
        await expectGone(bytes, lines);
        const [first, second] = await textOf(bytes);
        expect(wordsOf(first).sort()).toEqual(['12.5', 'אביב', 'בתל', 'מר']);
        expect(second).toBe('');
    }, 60_000);

    it('covers text that runs from top to bottom', async () => {
        const lines: Line[] = [{ before: 'WM', name: 'Bil', after: 'xy', font: 'latin', vertical: true, place: '1 0 0 1 200 85', noText: true }];
        const [{ area }] = await inkOf(await linesPdf(lines, true));
        for (const options of [{ terms: ['Bil'] }, { areas: { 0: [area] } }]) {
            const bytes = await redactWith(await linesPdf(lines), options);
            await expectGone(bytes, lines);
            // The letters next to the box go with it when it reaches into their room.
            expect((await textOf(bytes))[0].replace(/\s/g, '')).toMatch(/^WM?x?y$/);
        }
    }, 60_000);

    it('covers whole words of a scan, because its text does not fit each letter', async () => {
        const lines: Line[] = [{ before: 'Paid to ', name: 'MAMMA', after: ', iii' }];
        const seen = await openPdfjs(await linesPdf(lines));
        const { canvas } = await renderPdfjsPage(await seen.getPage(1), { scale: 4 });
        await seen.destroy();
        // A picture of the line, and the word on it the way OCR writes it: with letters of one width.
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const page = doc.addPage([WIDTH, HEIGHT]);
        page.drawImage(await doc.embedPng(await encodeCanvas(canvas, 'image/png')), { x: 0, y: 0, width: WIDTH, height: HEIGHT });
        const left = 20 + font.widthOfTextAtSize('Paid to ', 11);
        addInvisibleWords(doc, page, pageLayoutsOf(doc)[0], [{ text: 'MAMMA,', left, right: left + font.widthOfTextAtSize('MAMMA,', 11), top: 21, bottom: 32 }]);
        const bytes = await redactWith(await doc.save(), { terms: ['MAMMA'] });
        expect(await readable(bytes, await linesPdf(lines, true))).toEqual([0]);
        expect(await textOf(bytes)).toEqual(['']);
    }, 60_000);
});

describe('redact: pages with their own unit', () => {
    const lines: Line[] = ([0, 90] as const).map((rotate) => ({ before: 'Drawing checked by ', name: 'Bill Little', after: ' in May', userUnit: 2, rotate }));

    it('takes the words under a box out of the text and leaves the others in place', async () => {
        const areas = (await inkOf(await linesPdf(lines, true))).map(({ area }) => area);
        const bytes = await redactWith(await linesPdf(lines), { areas: { 0: areas } });
        await expectGone(bytes, lines);

        const places = await Promise.all([await linesPdf(lines), bytes].map(async (file) => {
            const doc = await openPdfjs(file);
            const found = await findText(doc, { terms: ['checked'] });
            await doc.destroy();
            return found;
        }));
        for (const page of [0, 1]) for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(places[0][page][key] - places[1][page][key])).toBeLessThan(0.02);
    }, 60_000);

    it('puts the words that OCR reads in the right place', async () => {
        const { outputs } = await ocr.run([asFile(await linesPdf(lines))], { ...ocr.DEFAULT_OCR_OPTIONS, redo: true }, quiet);
        const doc = await openPdfjs(only(outputs));
        const found = await findText(doc, { terms: ['checked'] });
        await doc.destroy();
        expect(found.map(({ page }) => page)).toEqual([0, 0, 1, 1]);
        for (const page of [0, 2]) for (const key of ['x', 'y'] as const) expect(Math.abs(found[page][key] - found[page + 1][key])).toBeLessThan(0.05);
    }, 90_000);
});

/** Every text inside the file, also where no reader shows it. */
const everythingIn = async (bytes: Uint8Array) => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const strings: string[] = [];
    const visit = (value: unknown): void => {
        if (value instanceof PDFString || value instanceof PDFHexString || value instanceof PDFName) strings.push(value.decodeText());
        else if (value instanceof PDFDict) value.values().forEach(visit);
        else if (value && typeof (value as { asArray?: unknown }).asArray === 'function') (value as { asArray: () => unknown[] }).asArray().forEach(visit);
    };
    for (const [, object] of doc.context.enumerateIndirectObjects()) visit(object);
    return [...strings, ...await textOf(bytes)].join('\n');
};

const start = async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const addPage = (text: string) => {
        const page = doc.addPage([400, 200]);
        page.drawText(text, { x: 40, y: 150, size: 12, font });
        return page;
    };
    const addNote = (page: PDFPage, entries: Record<string, unknown>): PDFRef => {
        const ref = doc.context.register(doc.context.obj({ Type: 'Annot', F: 4, ...entries } as unknown as Record<string, PDFObject>));
        page.node.addAnnot(ref);
        return ref;
    };
    /** What a stamp or a signature looks like. */
    const look = (text: string) => ({ N: doc.context.register(doc.context.stream(`BT /F 10 Tf 4 8 Td (${text}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 24], Resources: { Font: { F: font.ref } } })) });
    const addField = (name: string, value: string, page: PDFPage) => {
        const field = doc.getForm().createTextField(name);
        field.setText(value);
        field.addToPage(page, { x: 50, y: 100, width: 200, height: 24 });
        return field;
    };
    return { doc, addPage, addNote, addField, look };
};

/** Colour in the middle of the field, stamp or signature at 50, 100. */
const middle = async (bytes: Uint8Array, page: number) => {
    const { data, width } = (await picturesOf(bytes))[page];
    const at = ((Math.floor((200 - 112) * SCALE) * width) + (150 * SCALE)) * 4;
    return [...data.slice(at, at + 3)];
};

describe('redact: form values and links', () => {
    it('finds a name in form fields, links, stamps and comments, and removes all of them', async () => {
        const { doc, addPage, addNote, addField, look } = await start();
        addPage('Applicant: Jane Roe');
        addField('town', 'Leeds', addPage('Nothing to see'));
        addField('applicant', 'Jane Roe', addPage('Form'));
        addNote(addPage('Write to us'), { Subtype: 'Link', Rect: [40, 145, 110, 165], A: { S: 'URI', URI: PDFString.of('mailto:desk@example.org?subject=Jane%20Roe') } });
        addNote(addPage('Approved'), { Subtype: 'Stamp', Rect: [50, 100, 250, 124], AP: look('Approved by Jane Roe') });
        addNote(addPage('Discussed'), { Subtype: 'Text', Rect: [50, 100, 70, 120], Contents: PDFString.of('Ask Jane Roe') });
        const choice = doc.getForm().createDropdown('clerk');
        choice.addOptions(['Nobody', 'Jane Roe']);
        choice.addToPage(addPage('Choose'), { x: 50, y: 100, width: 200, height: 24 });

        for (const cleanHidden of [true, false]) {
            const bytes = await redactWith(await doc.save(), { terms: ['jane roe'], cleanHidden });
            expect(await everythingIn(bytes)).not.toMatch(/Jane|Roe/);
            for (const page of [2, 4, 6]) expect(await middle(bytes, page)).toEqual([0, 0, 0]);
            const clean = await PDFDocument.load(bytes);
            expect(clean.getForm().getFields().map((field) => field.getName())).toEqual(['town']);
            expect((await textOf(bytes))[1]).toBe('Nothing to see');
        }
    }, 120_000);

    it('removes a value that other parts of the form point at', async () => {
        const { doc, addPage, addNote, addField } = await start();
        const field = addField('applicant', 'Jane Roe', addPage('Name: Jane Roe'));
        // It is counted on, a button resets it, and another field with the name is on no page at all.
        const second = addPage('Second page');
        addNote(second, { Subtype: 'Widget', FT: 'Btn', T: PDFString.of('reset'), Rect: [50, 50, 90, 70], A: { S: 'ResetForm', Fields: [field.ref] } });
        const form = doc.getForm().acroForm.dict;
        form.set(PDFName.of('CO'), doc.context.obj([field.ref]));
        doc.getForm().acroForm.addField(doc.context.register(doc.context.obj({ FT: 'Tx', T: PDFString.of('spare'), V: PDFString.of('Jane Roe') })));
        form.set(PDFName.of('XFA'), PDFString.of('<name>Jane Roe</name>'));

        for (const options of [{ terms: ['Jane Roe'] }, { terms: ['Jane Roe'], areas: { 0: [{ page: 0, x: 0.1, y: 0.35, width: 0.6, height: 0.2 }] } }])
            expect(await everythingIn(await redactWith(await doc.save({ updateFieldAppearances: false }), options))).not.toMatch(/Jane|Roe/);
    }, 60_000);

    it('removes the signer of a signed file and says so', async () => {
        const { doc, addPage, addNote, look } = await start();
        addPage('Contract');
        const signature = doc.context.register(doc.context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', Name: PDFString.of('Jane Roe'), Contents: PDFHexString.of('00ff') }));
        const field = addNote(addPage('Signed'), { Subtype: 'Widget', FT: 'Sig', T: PDFString.of('signature'), Rect: [50, 100, 250, 124], V: signature, AP: look('Digitally signed by Jane Roe') });
        doc.getForm().acroForm.addField(field);
        doc.catalog.set(PDFName.of('Perms'), doc.context.obj({ DocMDP: signature }));
        const bytes = await doc.save({ updateFieldAppearances: false });

        const { outputs, warnings } = await redact.run([asFile(bytes)], { ...redact.DEFAULT_REDACT_OPTIONS, terms: ['Jane Roe'] }, quiet);
        expect(await everythingIn(only(outputs))).not.toMatch(/Jane|Roe/);
        expect(await middle(only(outputs), 1)).toEqual([0, 0, 0]);
        expect(warnings).toEqual([expect.stringMatching(/^[^.]*signature was removed, because it no longer fits the changed file\.$/)]);
        // The signer goes as well when only something else is covered, but not the picture of the signature.
        const other = await redact.run([asFile(bytes)], { ...redact.DEFAULT_REDACT_OPTIONS, terms: ['Contract'] }, quiet);
        expect(await everythingIn(only(other.outputs))).not.toMatch(/Jane|Roe/);
        expect(other.warnings).toEqual([expect.stringMatching(/Its picture is still on page 2\./)]);
    }, 60_000);

    it('counts an address and the link over it once', async () => {
        const { doc, addPage, addNote } = await start();
        addNote(addPage('jane@example.org'), { Subtype: 'Link', Rect: [40, 145, 140, 165], A: { S: 'URI', URI: PDFString.of('mailto:jane@example.org') } });
        const { outputs, facts } = await redact.run([asFile(await doc.save())], { ...redact.DEFAULT_REDACT_OPTIONS, patterns: ['email'] }, quiet);
        expect(facts?.[0].value).toBe('1');
        expect(await everythingIn(only(outputs))).not.toContain('jane');
    }, 60_000);

    it('removes a comment that only its author or its note gives away, and covers nothing for it', async () => {
        const { doc, addPage, addNote } = await start();
        const page = addPage('The rent is due on the first of May');
        const mark = addNote(page, { Subtype: 'Highlight', Rect: [40, 60, 360, 170], QuadPoints: [40, 170, 360, 170, 40, 60, 360, 60], T: PDFString.of('Jane Roe'), Contents: PDFString.of('Check this') });
        const popup = addNote(page, { Subtype: 'Popup', Rect: [150, 20, 350, 85], Parent: mark });
        doc.context.lookup(mark, PDFDict).set(PDFName.of('Popup'), popup);
        addNote(page, { Subtype: 'Text', Rect: [10, 10, 30, 30], T: PDFString.of('Tom'), Contents: PDFString.of('I agree'), IRT: mark });
        const file = asFile(await doc.save());
        for (const cleanHidden of [true, false]) {
            const { outputs, facts } = await redact.run([file], { ...redact.DEFAULT_REDACT_OPTIONS, terms: ['Jane Roe'], cleanHidden }, quiet);
            const everything = await everythingIn(only(outputs));
            expect(everything).not.toMatch(/Jane|Check this/);
            expect(everything).toContain('The rent is due on the first of May');
            if (!cleanHidden) expect(everything).toContain('I agree');
            expect(facts).toEqual([{ label: 'Comments removed', value: '1' }]);
        }
    }, 60_000);

    it('takes no page numbers and versions in web addresses for phone numbers and email addresses', async () => {
        const { doc, addPage, addNote } = await start();
        const addresses = ['https://www.example.com/article/123456789', 'https://example.com/profile/100012345678901', 'https://example.com/report-2024-05-1234.html', 'https://unpkg.example.com/react@18.2.0', 'https://example.com/a?mail=tom@example.org', 'tel:+441632960961', 'mailto:jane@example.org'];
        const page = addPage('Seven links');
        addresses.forEach((address, index) => addNote(page, { Subtype: 'Link', Rect: [40, 10 + (index * 18), 200, 24 + (index * 18)], A: { S: 'URI', URI: PDFString.of(address) } }));
        const reader = await openPdfjs(await doc.save());
        const found = await findText(reader, { terms: [], patterns: ['phone', 'email', 'aadhaar', 'card'] });
        // A name is still looked for everywhere.
        const named = await findText(reader, { terms: ['article'] });
        await reader.destroy();
        expect(found.map(({ text }) => text).sort()).toEqual(['+441632960961', 'jane@example.org', 'tom@example.org']);
        expect(named).toHaveLength(1);
    }, 60_000);

    it('leaves a field alone that a page without a box shows as well', async () => {
        const { doc, addPage, addField } = await start();
        const [first, second] = [addPage('Total'), addPage('Copy')];
        addField('sum', '1,250.00 paid', first);
        second.node.set(PDFName.of('Annots'), first.node.get(PDFName.of('Annots'))!);
        const bytes = await redactWith(await doc.save(), { areas: { 0: [{ page: 0, x: 0.05, y: 0.4, width: 0.8, height: 0.2 }] } });
        const after = await PDFDocument.load(bytes);
        expect(after.getForm().getTextField('sum').getText()).toBe('1,250.00 paid');
        expect(after.getPage(1).node.Annots()?.size()).toBe(1);
        expect(await middle(bytes, 0)).toEqual([0, 0, 0]);
    }, 60_000);
});

describe('the search while somebody types', () => {
    it('reads each page once, and stops when a new search has started', async () => {
        const { doc, addPage } = await start();
        ['Jane Roe', 'Tom', 'Jane Roe'].forEach((text) => addPage(text));
        const reader = await openPdfjs(await doc.save());
        const pages = vi.spyOn(reader, 'getPage');
        let asked = 0;
        expect(await findText(reader, { terms: ['jane'] }, () => { asked += 1; return asked > 1; })).toHaveLength(1);
        expect(pages).toHaveBeenCalledTimes(1);
        expect(await findText(reader, { terms: ['nobody'] })).toEqual([]);
        expect(pages).toHaveBeenCalledTimes(3);
        expect(await findText(reader, { terms: ['jane'] })).toHaveLength(2);
        expect(await findText(reader, { terms: ['nobody else'] })).toEqual([]);
        // Only the two pages with a name were opened again, to see where it stands.
        expect(pages).toHaveBeenCalledTimes(5);
        await reader.destroy();
    }, 60_000);
});
