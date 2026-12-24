import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFString, decodePDFRawStream, type PDFPage } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { SIGNATURE_WARNING } from '@/lib/digitalSignature';
import { openPdfjs } from '@/lib/pdfjs';
import * as merge from '@/service/operations/merge';
import * as organize from '@/service/operations/organize';
import * as split from '@/service/operations/split';
import type { OperationFile, OperationResult } from '@/types/operation';

import { asFile, makePdf, only, pixelAt, quiet, textOf } from './helpers';

const name = PDFName.of;
const KB = 1024;

const addLink = (page: PDFPage, target: object) => {
    const { context } = page.doc;
    page.node.addAnnot(context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 480, 200, 520], P: page.ref, ...target })));
};

/**
 * Three pages with every kind of connection between them. Page 2 is the one to leave out: all that belongs
 * to it has SECRET in it. The pages share one list of drawings, as some programs write them.
 */
const makeReport = async (): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    doc.setTitle('Yearly report');
    const { context, catalog } = doc;
    const font = context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }));
    const drawing = (text: string) => context.register(context.flateStream(`BT /F1 12 Tf 50 300 Td (${text}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 600], Resources: { Font: { F1: font } } }));
    const shared = context.register(context.obj({ Font: { F1: font }, XObject: { D0: drawing('DRAWING ONE'), D1: drawing('SECRET DRAWING'), D2: drawing('DRAWING THREE') } }));
    const pages = ['FIRST', 'SECRET', 'THIRD'].map((text, index) => {
        const page = doc.addPage([400, 600]);
        page.node.set(name('Resources'), shared);
        page.node.set(name('Contents'), context.register(context.flateStream(`BT /F1 24 Tf 50 500 Td (${text}) Tj ET /D${index} Do`)));
        return page;
    });
    const [first, secret, third] = pages;

    // Named places, in the new and in the old way.
    catalog.set(name('Names'), context.obj({ Dests: { Names: [PDFString.of('SECRET PLACE'), [secret.ref, 'Fit'], PDFString.of('third place'), { D: [third.ref, 'Fit'] }] } }));
    catalog.set(name('Dests'), context.obj({ SECRETOLD: [secret.ref, 'Fit'], ThirdOld: [third.ref, 'Fit'] }));

    // Tags, with the text of page 2 once more.
    const tags = context.nextRef();
    const paragraphs = pages.map((page, index) => context.register(context.obj({ Type: 'StructElem', S: 'P', P: tags, Pg: page.ref, K: 0, ActualText: PDFString.of(index === 1 ? 'SECRET TAG' : 'tag') })));
    context.assign(tags, context.obj({ Type: 'StructTreeRoot', K: paragraphs }));
    catalog.set(name('StructTreeRoot'), tags);

    for (const [page, others] of [[secret, 'SECRET'], [third, 'third']] as const) {
        const contents = PDFString.of(`Go to ${others}`);
        addLink(first, { Dest: [page.ref, 'Fit'], Contents: contents });
        addLink(first, { A: { S: 'GoTo', D: [page.ref, 'XYZ', 0, 600, 0], SD: [paragraphs[pages.indexOf(page)], 'Fit'] } });
        addLink(first, { A: { S: 'GoTo', D: PDFString.of(page === secret ? 'SECRET PLACE' : 'third place') } });
        addLink(first, { Dest: name(page === secret ? 'SECRETOLD' : 'ThirdOld') });
    }
    addLink(first, { A: { S: 'URI', URI: PDFString.of('https://example.com/'), Next: { S: 'GoTo', D: [secret.ref, 'Fit'] } } });
    addLink(third, { Dest: [first.ref, 'Fit'] });
    // One link that is written into the list of the page itself.
    first.node.Annots()!.push(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], Contents: PDFString.of('SECRET LINK'), Dest: [secret.ref, 'Fit'] }));

    // An article that runs over the first two pages.
    const [thread, one, two] = [context.nextRef(), context.nextRef(), context.nextRef()];
    context.assign(thread, context.obj({ Type: 'Thread', F: one, I: { Title: PDFString.of('SECRET ARTICLE') } }));
    context.assign(one, context.obj({ T: thread, N: two, V: two, P: first.ref, R: [0, 0, 100, 100] }));
    context.assign(two, context.obj({ T: thread, N: one, V: one, P: secret.ref, R: [0, 0, 100, 100] }));
    first.node.set(name('B'), context.obj([one]));
    secret.node.set(name('B'), context.obj([two]));
    catalog.set(name('Threads'), context.obj([thread]));

    const form = doc.getForm();
    const field = (title: string, value: string, places: PDFPage[]) => {
        const text = form.createTextField(title);
        text.setText(value);
        places.forEach((page) => text.addToPage(page, { x: 50, y: 100, width: 200, height: 20 }));
        return text;
    };
    field('person.name', 'Ada', [first, secret]);
    field('person.city', 'London', [third]);
    const salary = field('person.salary', 'SECRET SALARY', [secret]);
    const reset = form.createButton('reset');
    reset.addToPage('Reset', first, { x: 50, y: 50, width: 80, height: 20 });
    reset.acroField.getWidgets()[0].dict.set(name('A'), context.obj({ S: 'ResetForm', Fields: [salary.ref] }));
    form.acroForm.dict.set(name('CO'), context.obj([salary.ref]));

    // Chapters: First, SECRET (with a part on page 3 inside), Third.
    const outlines = context.nextRef();
    const [a, b, inside, c] = Array.from({ length: 4 }, () => context.nextRef());
    context.assign(a, context.obj({ Title: PDFHexString.fromText('First chapter'), Parent: outlines, Next: b, Dest: [first.ref, 'Fit'] }));
    context.assign(b, context.obj({ Title: PDFHexString.fromText('SECRET chapter'), Parent: outlines, Prev: a, Next: c, First: inside, Last: inside, Count: 1, Dest: PDFString.of('SECRET PLACE') }));
    context.assign(inside, context.obj({ Title: PDFHexString.fromText('Inside'), Parent: b, Dest: PDFString.of('third place') }));
    context.assign(c, context.obj({ Title: PDFHexString.fromText('Third chapter'), Parent: outlines, Prev: b, A: { S: 'GoTo', D: [third.ref, 'Fit'] } }));
    context.assign(outlines, context.obj({ Type: 'Outlines', First: a, Last: c, Count: 4 }));
    catalog.set(name('Outlines'), outlines);

    return doc.save();
};

/** Everything a file holds, used or not: each object and each stream, unpacked. */
const everythingIn = async (bytes: Uint8Array): Promise<string> => {
    const { context } = await PDFDocument.load(bytes, { updateMetadata: false });
    const parts = context.enumerateIndirectObjects().map(([, object]) => {
        if (!(object instanceof PDFRawStream)) return object.toString();
        const filter = object.dict.get(name('Filter'));
        return object.dict.toString() + Buffer.from(filter ? decodePDFRawStream(object).decode() : object.contents).toString('latin1');
    });
    return [...parts, String(context.trailerInfo.Info)].join('\n');
};

/** Text can be stored as it is, or as hexadecimal in one or two bytes per letter. */
const holds = (everything: string, text: string): boolean => {
    const codes = [...text].map((letter) => letter.charCodeAt(0).toString(16));
    return [text, codes.join(''), codes.map((code) => `00${code}`).join('')].some((form) => everything.toLowerCase().includes(form.toLowerCase()));
};

/** Pages of the new file the links on one page lead to, counted from 1. */
const linkedPages = async (bytes: Uint8Array, page: number): Promise<number[]> => {
    const doc = await openPdfjs(bytes);
    const annotations = await (await doc.getPage(page)).getAnnotations() as { subtype: string; dest?: unknown }[];
    const targets = annotations.filter(({ subtype, dest }) => subtype === 'Link' && dest);
    const numbers = await Promise.all(targets.map(async ({ dest }) => {
        const place = typeof dest === 'string' ? await doc.getDestination(dest) : dest as unknown[];
        return place ? (await doc.getPageIndex(place[0] as { num: number; gen: number })) + 1 : 0;
    }));
    await doc.destroy();
    return numbers;
};

const pageObjects = async (bytes: Uint8Array): Promise<number> =>
    (await PDFDocument.load(bytes)).context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFDict && object.get(name('Type')) === name('Page')).length;

const outlineOf = async (bytes: Uint8Array) => {
    const doc = await openPdfjs(bytes);
    type Item = { title: string; dest: unknown[]; items: Item[] };
    const read = (items: Item[]): Promise<unknown[]> => Promise.all(items.map(async ({ title, dest, items: inner }) =>
        [title, (await doc.getPageIndex(dest[0] as { num: number; gen: number })) + 1, ...(inner.length > 0 ? [await read(inner)] : [])]));
    const outline = await read((await doc.getOutline() ?? []) as unknown as Item[]);
    await doc.destroy();
    return outline;
};

const place = (file: number | null, page: number, rotation = 0) => ({ file, page, rotation });
const runSplit = (files: OperationFile[], options: Partial<split.SplitOptions>) => split.run(files, { ...split.DEFAULT_SPLIT_OPTIONS, ...options }, quiet);

const WAYS: [string, (report: OperationFile) => Promise<OperationResult>][] = [
    ['Organize with one file', (report) => organize.run([report], { pages: [place(0, 2), place(0, 0)] }, quiet)],
    ['Organize with one file and a repeated page', (report) => organize.run([report], { pages: [place(0, 0), place(0, 0), place(0, 2)] }, quiet)],
    ['Organize with two files', async (report) => organize.run([asFile(await makePdf(['Other']), 'other.pdf'), report], { pages: [place(1, 0), place(0, 0), place(1, 2)] }, quiet)],
    ['Split by range', (report) => runSplit([report], { ranges: '1, 3' })],
    ['Split by range into one file', (report) => runSplit([report], { ranges: '1, 3', oneFile: true })],
    ['Split into chosen pages', (report) => runSplit([report], { mode: 'extract-selected', ranges: '1, 3' })],
];

describe('a page that is left out', () => {
    it('is really in the report the tests use', async () => {
        const everything = await everythingIn(await makeReport());
        for (const text of ['SECRET) Tj', 'SECRET DRAWING', 'SECRET TAG', 'SECRET PLACE', 'SECRETOLD', 'SECRET ARTICLE', 'SECRET SALARY', 'SECRET chapter']) expect(holds(everything, text), text).toBe(true);
    });

    it.each(WAYS)('is nowhere in the new file: %s', async (_way, run) => {
        const { outputs } = await run(asFile(await makeReport(), 'report.pdf'));
        for (const { bytes } of outputs) {
            const everything = await everythingIn(bytes);
            for (const text of await textOf(bytes)) expect(text).toMatch(/^(FIRST DRAWING ONE|THIRD DRAWING THREE|Other)/);
            expect(everything.match(/[^\n]{0,60}SECRET[^\n]{0,30}/g)).toBeNull();
            expect(holds(everything, 'SECRET')).toBe(false);
            expect(await pageObjects(bytes)).toBe((await PDFDocument.load(bytes)).getPageCount());
        }
    });

    it('is nowhere in the parts of a split by size', async () => {
        const { outputs } = await runSplit([asFile(await makeReport())], { mode: 'size', maxMegabytes: 0.0001 });
        expect(outputs).toHaveLength(3);
        expect(holds(await everythingIn(outputs[0].bytes), 'SECRET')).toBe(false);
        expect(holds(await everythingIn(outputs[2].bytes), 'SECRET')).toBe(false);
    });

    it('is not brought back by a signature that points to the whole document', async () => {
        const doc = await PDFDocument.load(await makeReport());
        const { context } = doc;
        const value = context.register(context.obj({ Type: 'Sig', Reference: [{ Type: 'SigRef', Data: context.trailerInfo.Root! }] }));
        doc.getPage(0).node.addAnnot(context.register(context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('sign'), Rect: [0, 0, 9, 9], V: value })));
        const { outputs } = await runSplit([asFile(await doc.save())], { ranges: '1' });
        expect(holds(await everythingIn(only(outputs)), 'SECRET')).toBe(false);
    });
});

describe('a page that is left out, in unusual files', () => {
    it('does not stay in the second version of a form or in a field without a listed place', async () => {
        const doc = await PDFDocument.load(await makeReport());
        const { context } = doc;
        const form = doc.catalog.lookup(name('AcroForm'), PDFDict);
        form.set(name('XFA'), context.register(context.flateStream('<value>SECRET XFA</value>')));
        const field = context.register(context.obj({ Subtype: 'Widget', FT: 'Tx', T: PDFString.of('loose'), V: PDFString.of('SECRET LOOSE'), P: doc.getPage(1).ref }));
        form.lookup(name('Fields'), PDFArray).push(field);
        form.lookup(name('CO'), PDFArray).push(field);
        const { outputs } = await organize.run([asFile(await doc.save())], { pages: [place(0, 0), place(0, 2)] }, quiet);
        expect(holds(await everythingIn(only(outputs)), 'SECRET')).toBe(false);
    });

    it('is dropped when an earlier program took it out of the page list only', async () => {
        const doc = await PDFDocument.load(await makePdf(['KEPT', 'SECRET']));
        addLink(doc.getPage(0), { Dest: [doc.getPage(1).ref, 'Fit'] });
        doc.removePage(1);
        const old = await doc.save();
        expect(holds(await everythingIn(old), 'SECRET')).toBe(true);
        for (const { outputs } of [await merge.run([asFile(old)], merge.DEFAULT_MERGE_OPTIONS, quiet), await organize.run([asFile(old)], { pages: [place(0, 0, 90)] }, quiet)]) {
            expect(holds(await everythingIn(only(outputs)), 'SECRET')).toBe(false);
        }
    });
});

/** Two pages with one list of resources for both. Page 1 draws a black picture, page 2 one with SECRET in its data. */
const makePictures = async (change: (parts: { doc: PDFDocument; shared: PDFDict; sharedRef: PDFRef; contents: string[]; form: (content: string, resources?: PDFRef | object, more?: object) => PDFRef }) => void) => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const picture = (data: Uint8Array | string) => context.register(context.stream(data, { Type: 'XObject', Subtype: 'Image', Width: 4, Height: 4, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
    const shared = context.obj({ XObject: { Im0: picture(new Uint8Array(16)), Im1: picture('SECRET PICTURE !') } });
    const sharedRef = context.register(shared);
    const contents = ['q 400 0 0 300 0 0 cm /Im0 Do Q', 'q 400 0 0 300 0 0 cm /Im1 Do Q'];
    const form = (content: string, resources?: PDFRef | object, more: object = { Type: 'XObject', Subtype: 'Form' }) =>
        context.register(context.stream(content, { BBox: [0, 0, 400, 600], ...(resources ? { Resources: resources } : {}), ...more } as Parameters<typeof context.stream>[1]));
    const pages = contents.map(() => doc.addPage([400, 600]));
    change({ doc, shared, sharedRef, contents, form });
    pages.forEach((page, index) => {
        page.node.set(name('Resources'), sharedRef);
        page.node.set(name('Contents'), context.register(context.stream(contents[index])));
    });
    return asFile(await doc.save(), 'pictures.pdf');
};

const KEEP_FIRST: [string, (file: OperationFile) => Promise<OperationResult>][] = [
    ['Organize', (file) => organize.run([file], { pages: [place(0, 0)] }, quiet)],
    ['Split', (file) => runSplit([file], { ranges: '1' })],
];

describe.each(KEEP_FIRST)('a list of pictures that the kept page shares with the page left out: %s', (_way, run) => {
    it.each<[string, Parameters<typeof makePictures>[0]]>([
        ['the page', () => { }],
        ['the form of the document', ({ doc, sharedRef }) => {
            const form = doc.getForm();
            form.createTextField('name').addToPage(doc.getPage(0), { x: 50, y: 400, width: 100, height: 20 });
            form.acroForm.dict.set(name('DR'), sharedRef);
        }],
        ['the look of a form field', ({ doc, sharedRef, form }) => {
            doc.getPage(0).node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Widget', Rect: [0, 400, 100, 500], AP: { N: form('/Im0 Do', sharedRef) } })));
        }],
        ['a drawing', ({ doc, shared, sharedRef, contents, form }) => {
            shared.lookup(name('XObject'), PDFDict).set(name('Fm0'), form('/Im0 Do', sharedRef));
            contents[0] += ' /Fm0 Do';
            expect(doc.getPageCount()).toBe(2);
        }],
        ['a pattern', ({ doc, shared, contents, form }) => {
            const pictures = shared.lookup(name('XObject'), PDFDict);
            const pattern = (key: string) => form(`/${key} Do`, { XObject: { [key]: pictures.get(name(key)) } }, { PatternType: 1, PaintType: 1, TilingType: 1, XStep: 10, YStep: 10 });
            shared.set(name('Pattern'), doc.context.obj({ P0: pattern('Im0'), P1: pattern('Im1') }));
            contents.forEach((_, index) => { contents[index] = `/Pattern cs /P${index} scn 0 0 400 300 re f`; });
        }],
        ['a soft mask', ({ doc, shared, contents, form }) => {
            const pictures = shared.lookup(name('XObject'), PDFDict);
            const mask = (key: string) => ({ SMask: { S: 'Luminosity', G: form(`/${key} Do`, { XObject: { [key]: pictures.get(name(key)) } }, { Type: 'XObject', Subtype: 'Form', Group: { S: 'Transparency', CS: 'DeviceGray' } }) } });
            shared.set(name('ExtGState'), doc.context.obj({ G0: mask('Im0'), G1: mask('Im1') }));
            contents.forEach((_, index) => { contents[index] = `/G${index} gs 0 0 400 300 re f`; });
        }],
    ])('leaves nothing of the other page behind through %s', async (_place, change) => {
        const file = await makePictures(change);
        expect(await everythingIn(new Uint8Array(await file.blob.arrayBuffer()))).toContain('SECRET');
        const bytes = only((await run(file)).outputs);
        const everything = await everythingIn(bytes);
        expect(everything).not.toContain('SECRET');
        expect(everything).not.toContain('Im1');
        expect(everything).toContain('\0'.repeat(16));
    });

    it.each<[string, Parameters<typeof makePictures>[0]]>([
        ['after a small picture inside the text of the page', ({ contents }) => {
            contents[0] = `q 10 0 0 10 300 500 cm BI /W 1 /H 1 /BPC 8 /CS /G /F /AHx ID 80>EI Q ${contents[0]}`;
        }],
        ['as a letter of a font', ({ doc, shared, contents }) => {
            const glyph = doc.context.register(doc.context.stream('1000 0 d0 1000 0 0 1000 0 0 cm /Im0 Do'));
            shared.set(name('Font'), doc.context.obj({ T3: { Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 1000, 1000], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], CharProcs: { a: glyph }, Encoding: { Type: 'Encoding', Differences: [97, 'a'] }, FirstChar: 97, LastChar: 97, Widths: [1000] } }));
            contents[0] = 'BT /T3 300 Tf 0 0 Td (a) Tj ET';
        }],
        ['in a soft mask', ({ doc, shared, contents, form }) => {
            const group = { Type: 'XObject', Subtype: 'Form', Group: { S: 'Transparency', CS: 'DeviceGray' } };
            const white = form('1 g 0 0 400 600 re f q 400 0 0 300 0 0 cm /Im0 Do Q', undefined, group);
            shared.set(name('ExtGState'), doc.context.obj({ G0: { SMask: { S: 'Luminosity', G: white } } }));
            contents[0] = '0 g 0 400 400 100 re f /G0 gs 1 0 0 rg 0 0 400 600 re f';
        }],
        ['in a drawing without a list of its own', ({ shared, contents, form }) => {
            shared.lookup(name('XObject'), PDFDict).set(name('Fm0'), form(contents[0]));
            contents[0] = '/Fm0 Do';
        }],
    ])('keeps a picture that is drawn %s', async (_place, change) => {
        const file = await makePictures(change);
        const before = await pixelAt(new Uint8Array(await file.blob.arrayBuffer()), 0.3, 0.8);
        const bytes = only((await run(file)).outputs);
        expect(await pixelAt(bytes, 0.3, 0.8)).toEqual(before);
        expect(await everythingIn(bytes)).not.toContain('SECRET');
    });
});

describe('links between kept pages', () => {
    it.each([
        ['Organize with one file', WAYS[0][1], 2, [1, 1, 1, 1], 1, [2]],
        ['Organize with a repeated page', WAYS[1][1], 1, [3, 3, 3, 3], 3, [1]],
        ['Organize with two files', WAYS[2][1], 1, [3, 3, 3, 3], 3, [1]],
        ['Split by range into one file', WAYS[4][1], 1, [2, 2, 2, 2], 2, [1]],
        ['Merge', async (report: OperationFile) => merge.run([asFile(await makePdf(['Other'])), report], merge.DEFAULT_MERGE_OPTIONS, quiet), 2, [3, 3, 3, 3, 3, 4, 4, 4, 4], 4, [2]],
    ] as const)('lead to the page in the new file: %s', async (_way, run, from, to, back, target) => {
        const bytes = only((await run(asFile(await makeReport(), 'report.pdf'))).outputs);
        expect((await linkedPages(bytes, from)).sort()).toEqual(to);
        expect(await linkedPages(bytes, back)).toEqual(target);
        expect(await pageObjects(bytes)).toBe((await PDFDocument.load(bytes)).getPageCount());
    });
});

describe('a resource that all pages share', () => {
    /** 20 pages that draw the same 200 KB picture. */
    const makeShared = async () => {
        const doc = await PDFDocument.create();
        const { context } = doc;
        const noise = new Uint8Array(200 * KB);
        for (let index = 0, seed = 1; index < noise.length; index += 1) { seed = (seed * 48271) % 2147483647; noise[index] = seed; }
        const picture = context.register(context.stream(noise, { Type: 'XObject', Subtype: 'Image', Width: 512, Height: 400, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
        for (let index = 0; index < 20; index += 1) {
            const page = doc.addPage([400, 600]);
            page.node.set(name('Resources'), context.obj({ XObject: { Im0: picture } }));
            page.node.set(name('Contents'), context.register(context.stream('q 400 0 0 300 0 0 cm /Im0 Do Q')));
        }
        return asFile(await doc.save(), 'shared.pdf');
    };
    const all = Array.from({ length: 20 }, (_, page) => page);

    it.each<[string, (file: OperationFile) => Promise<OperationResult>]>([
        ['Organize', (file) => organize.run([file], { pages: [...all].reverse().map((page) => place(0, page)) }, quiet)],
        ['Organize with repeated pages', (file) => organize.run([file], { pages: [...all, ...all].map((page) => place(0, page)) }, quiet)],
        ['Organize with two files', async (file) => organize.run([file, asFile(await makePdf(['x']))], { pages: [...all.map((page) => place(0, page)), place(1, 0)] }, quiet)],
        ['Split page by page into one file', (file) => runSplit([file], { mode: 'extract-all', oneFile: true })],
        ['Split every 3 pages into one file', (file) => runSplit([file], { mode: 'fixed', every: 3, oneFile: true })],
        ['Split by range into one file', (file) => runSplit([file], { ranges: '1-5, 3-12, 20', oneFile: true })],
        ['Merge', async (file) => merge.run([file, asFile(await makePdf(['x']))], merge.DEFAULT_MERGE_OPTIONS, quiet)],
    ])('is stored once: %s', async (_way, run) => {
        const bytes = only((await run(await makeShared())).outputs);
        expect(bytes.length).toBeGreaterThan(200 * KB);
        expect(bytes.length).toBeLessThan(220 * KB);
    });
});

describe('form, bookmarks and title', () => {
    it('stay when Organize changes one file', async () => {
        const { outputs, warnings } = await organize.run([asFile(await makeReport())], { pages: [place(0, 0, 90), place(0, 1), place(null, 0), place(0, 2)] }, quiet);
        const doc = await PDFDocument.load(only(outputs), { updateMetadata: false });
        expect(warnings ?? []).toEqual([]);
        expect(doc.getPages().map((page) => page.getRotation().angle)).toEqual([90, 0, 0, 0]);
        expect(doc.getTitle()).toBe('Yearly report');
        const form = doc.getForm();
        expect(form.getFields().map((field) => field.getName()).sort()).toEqual(['person.city', 'person.name', 'person.salary', 'reset']);
        expect(form.getTextField('person.name').getText()).toBe('Ada');
        expect(form.getTextField('person.name').acroField.getWidgets().map((widget) => widget.P())).toEqual([doc.getPage(0).ref, doc.getPage(1).ref]);
        expect(await outlineOf(only(outputs))).toEqual([['First chapter', 1], ['SECRET chapter', 2, [['Inside', 4]]], ['Third chapter', 4]]);
        // Nothing was left out, so the tags for screen readers still fit.
        expect(doc.catalog.lookup(name('StructTreeRoot'), PDFDict).lookup(name('K'), PDFArray).size()).toBe(3);
    });

    it('stay for the pages Organize keeps', async () => {
        const { outputs, warnings } = await organize.run([asFile(await makeReport())], { pages: [place(0, 2), place(0, 0)] }, quiet);
        const doc = await PDFDocument.load(only(outputs), { updateMetadata: false });
        expect(warnings ?? []).toEqual([]);
        expect(doc.getTitle()).toBe('Yearly report');
        const form = doc.getForm();
        expect(form.getFields().map((field) => field.getName()).sort()).toEqual(['person.city', 'person.name', 'reset']);
        expect(form.getTextField('person.name').acroField.getWidgets().map((widget) => widget.P())).toEqual([doc.getPage(1).ref]);
        form.getTextField('person.city').setText('Paris');
        expect((await PDFDocument.load(await doc.save())).getForm().getTextField('person.city').getText()).toBe('Paris');
        expect(await outlineOf(only(outputs))).toEqual([['First chapter', 2], ['Inside', 1], ['Third chapter', 1]]);
    });

    it('says that fields on a repeated page do not work twice', async () => {
        const { outputs, warnings } = await organize.run([asFile(await makeReport(), 'report.pdf')], { pages: [place(0, 0), place(0, 0)] }, quiet);
        expect(warnings).toEqual([expect.stringContaining('report.pdf: ')]);
        const doc = await PDFDocument.load(only(outputs));
        const [first, second] = doc.getPages().map((page) => page.node.Annots()!.asArray());
        expect(second).toHaveLength(first.length);
        expect(second.some((ref) => first.includes(ref as PDFRef))).toBe(false);
        expect(doc.getForm().getTextField('person.name').acroField.getWidgets()).toHaveLength(1);
    });

    it('keeps the first copy of a page as the one to fill in, when a field is also its own place', async () => {
        const doc = await PDFDocument.create();
        const { context } = doc;
        const page = doc.addPage([400, 600]);
        const field = context.register(context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of('name'), Rect: [50, 400, 200, 420], P: page.ref }));
        page.node.addAnnot(field);
        doc.catalog.set(name('AcroForm'), context.obj({ Fields: [field] }));
        const { outputs } = await organize.run([asFile(await doc.save())], { pages: [place(0, 0), place(0, 0), place(0, 0)] }, quiet);
        const copy = await PDFDocument.load(only(outputs));
        const places = copy.getPages().map((one) => one.node.Annots()!.get(0));
        expect(new Set(places).size).toBe(3);
        expect(copy.catalog.lookup(name('AcroForm'), PDFDict).lookup(name('Fields'), PDFArray).asArray()).toEqual([places[0]]);
    });

    it.each<[string, (files: OperationFile[]) => Promise<OperationResult>]>([
        ['Merge', (files) => merge.run(files, merge.DEFAULT_MERGE_OPTIONS, quiet)],
        ['Split', (files) => runSplit(files, { mode: 'extract-all' })],
        ['Split by size', (files) => runSplit(files, { mode: 'size', maxMegabytes: 1 })],
        ['Organize with several files', (files) => organize.run(files, { pages: files.flatMap((_, file) => [place(file, 0), place(null, 0)]) }, quiet)],
    ])('are named in a warning when they get lost: %s', async (_way, run) => {
        const { warnings } = await run([asFile(await makePdf(['x']), 'plain.pdf'), asFile(await makeReport(), 'report.pdf')]);
        expect(warnings).toEqual([expect.stringMatching(/^report\.pdf: .*form fields.*bookmarks/)]);
    });

    it('does not warn about fields on pages that are not used', async () => {
        const doc = await PDFDocument.load(await makePdf(['a', 'b']));
        doc.getForm().createTextField('late').addToPage(doc.getPage(1));
        const { warnings } = await runSplit([asFile(await doc.save())], { ranges: '1' });
        expect(warnings).toEqual([]);
    });
});

describe('merge bookmarks', () => {
    it('point to the right pages when a file with the same name fails', async () => {
        const damaged = asFile(new TextEncoder().encode('not a PDF'), 'scan.pdf');
        const { outputs, warnings, facts } = await merge.run([
            asFile(await makePdf(['1', '2', '3']), 'scan.pdf'), damaged, asFile(await makePdf(['4']), 'contract.pdf'), damaged, asFile(await makePdf(['5']), 'letter.pdf'),
        ], merge.DEFAULT_MERGE_OPTIONS, quiet);
        expect(await outlineOf(only(outputs))).toEqual([['scan', 1], ['contract', 4], ['letter', 5]]);
        expect(warnings).toHaveLength(2);
        expect(facts).toEqual([{ label: 'Files joined', value: '3' }]);
    });
});

describe('a signed file', () => {
    const makeSigned = async () => {
        const doc = await PDFDocument.load(await makePdf(['One', 'Two']));
        const { context, catalog } = doc;
        const value = context.register(context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 10, 20, 10], Contents: PDFHexString.of('00') }));
        const field = context.register(context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('sign'), Rect: [0, 0, 0, 0], P: doc.getPage(0).ref, V: value }));
        doc.getPage(0).node.addAnnot(field);
        catalog.set(name('AcroForm'), context.obj({ Fields: [field], SigFlags: 3 }));
        catalog.set(name('Perms'), context.obj({ DocMDP: value }));
        catalog.set(name('DSS'), context.obj({ Certs: [] }));
        return asFile(await doc.save(), 'signed.pdf');
    };

    it.each<[string, (file: OperationFile) => Promise<OperationResult>]>([
        ['Organize', (file) => organize.run([file], { pages: [place(0, 0, 90), place(0, 1)] }, quiet)],
        ['Organize with two files', async (file) => organize.run([file, asFile(await makePdf(['x']))], { pages: [place(0, 0), place(1, 0)] }, quiet)],
        ['Split', (file) => runSplit([file], { mode: 'extract-all' })],
        ['Split by size', (file) => runSplit([file], { mode: 'size', maxMegabytes: 1 })],
        ['Merge', async (file) => merge.run([file, asFile(await makePdf(['x']))], merge.DEFAULT_MERGE_OPTIONS, quiet)],
    ])('is not passed on as if the signature still counted: %s', async (_way, run) => {
        const { outputs, warnings } = await run(await makeSigned());
        expect(warnings).toContain(`signed.pdf: ${SIGNATURE_WARNING}`);
        const { catalog } = await PDFDocument.load(outputs[0].bytes);
        expect([catalog.has(name('Perms')), catalog.has(name('DSS'))]).toEqual([false, false]);
    });
});

describe('a page that the file lists twice', () => {
    it('turns alone', async () => {
        const doc = await PDFDocument.load(await makePdf(['One', 'Two']));
        const tree = doc.catalog.Pages();
        const kids = tree.Kids();
        kids.push(kids.get(0));
        tree.set(name('Count'), doc.context.obj(3));
        const file = asFile(await doc.save());
        for (const turned of [0, 2]) {
            const { outputs } = await organize.run([file], { pages: [0, 1, 2].map((page) => place(0, page, page === turned ? 90 : 0)) }, quiet);
            const angles = (await PDFDocument.load(only(outputs))).getPages().map((page) => page.getRotation().angle);
            expect(angles).toEqual([0, 1, 2].map((page) => (page === turned ? 90 : 0)));
            expect(await textOf(only(outputs))).toEqual(['One', 'Two', 'One']);
        }
    });
});
