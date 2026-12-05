import {
    PDFArray,
    PDFDict,
    PDFDocument,
    PDFName,
    PDFRef,
    PDFString,
    decodePDFRawStream,
    type PDFPage,
    type PDFRawStream,
} from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { appearancePlacement, flattenAnnotationsUnder, type PdfBox } from '@/lib/editAnnotationFlatten';

const box = (left: number, bottom: number, right: number, top: number): PdfBox => ({ left, bottom, right, top });

/** A one-page document; `names` maps appearance streams to the annotation they belong to. */
const createDoc = async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    return { doc, page, names: new Map<number, string>() };
};

type TestDoc = Awaited<ReturnType<typeof createDoc>>;

const addAppearance = ({ doc, names }: TestDoc, name: string, dict: Record<string, unknown> = {}): PDFRef => {
    const ref = doc.context.register(doc.context.stream('0 0 1 rg 0 0 100 20 re f', {
        Type: 'XObject',
        Subtype: 'Form',
        BBox: [0, 0, 100, 20],
        ...dict,
    }));
    names.set(ref.objectNumber, name);
    return ref;
};

const addAnnotation = (
    test: TestDoc,
    name: string,
    rect: number[],
    extra: Record<string, unknown> = {},
    page: PDFPage = test.page,
): PDFRef => {
    const ref = test.doc.context.register(test.doc.context.obj({
        Type: 'Annot',
        Subtype: 'Stamp',
        Rect: rect,
        F: 4,
        AP: { N: addAppearance(test, name) },
        ...extra,
        NM: PDFString.of(name),
    } as Parameters<typeof test.doc.context.obj>[0]));
    page.node.addAnnot(ref);
    return ref;
};

const roundTrip = async (doc: PDFDocument): Promise<PDFDocument> => PDFDocument.load(await doc.save());

const latin1 = new TextDecoder('latin1');

const pageContent = (doc: PDFDocument, pageIndex = 0): string => {
    const contents = doc.getPages()[pageIndex].node.Contents();
    if (!contents)
        return '';
    const streams = contents instanceof PDFArray
        ? contents.asArray().map((entry) => doc.context.lookup(entry))
        : [contents];
    return streams
        .map((stream) => latin1.decode(decodePDFRawStream(stream as PDFRawStream).decode()))
        .join('\n');
};

/** The names (/NM) of the annotations left on a page, in order. */
const remaining = (doc: PDFDocument, pageIndex = 0): string[] => {
    const annots = doc.context.lookup(doc.getPages()[pageIndex].node.get(PDFName.of('Annots')));
    if (!(annots instanceof PDFArray))
        return [];
    return annots.asArray().map((item) => {
        const name = doc.context.lookup(item, PDFDict).lookup(PDFName.of('NM'));
        return name instanceof PDFString ? name.decodeText() : '?';
    });
};

/** The annotations whose appearances the page content paints, in painting order. */
const painted = (doc: PDFDocument, names: Map<number, string>, pageIndex = 0): string[] => {
    const page = doc.getPages()[pageIndex];
    const xObjects = doc.context.lookup(page.node.Resources()?.get(PDFName.of('XObject')));
    return [...pageContent(doc, pageIndex).matchAll(/\/(\S+) Do/g)].map(([, key]) => {
        const ref = xObjects instanceof PDFDict ? xObjects.get(PDFName.of(key)) : undefined;
        return ref instanceof PDFRef ? names.get(ref.objectNumber) ?? '?' : '?';
    });
};

describe('flattenAnnotationsUnder', () => {
    it('paints an annotation that an edit overlaps into the page and removes it', async () => {
        const test = await createDoc();
        addAnnotation(test, 'stamp', [100, 600, 200, 620]);

        flattenAnnotationsUnder(test.doc, test.page, [box(150, 590, 300, 610)]);
        const doc = await roundTrip(test.doc);

        expect(remaining(doc)).toEqual([]);
        expect(painted(doc, test.names)).toEqual(['stamp']);
        expect(pageContent(doc)).toMatch(/q\s+1 0 0 1 100 600 cm\s+\/\S+ Do\s+Q/);
    });

    it('leaves annotations that no edit touches', async () => {
        const test = await createDoc();
        addAnnotation(test, 'near', [100, 600, 200, 620]);
        addAnnotation(test, 'far', [100, 100, 200, 120]);

        flattenAnnotationsUnder(test.doc, test.page, [box(90, 590, 210, 630)]);
        const doc = await roundTrip(test.doc);

        expect(remaining(doc)).toEqual(['far']);
        expect(painted(doc, test.names)).toEqual(['near']);
    });

    it('does nothing when the edits touch no annotation', async () => {
        const test = await createDoc();
        addAnnotation(test, 'stamp', [100, 600, 200, 620]);

        flattenAnnotationsUnder(test.doc, test.page, [box(300, 300, 400, 400), box(200, 620, 250, 650)]);
        const doc = await roundTrip(test.doc);

        expect(remaining(doc)).toEqual(['stamp']);
        expect(painted(doc, test.names)).toEqual([]);
    });

    it('takes along annotations underneath that overlap a painted one, keeping their order', async () => {
        const test = await createDoc();
        addAnnotation(test, 'below', [100, 600, 200, 620]);
        addAnnotation(test, 'touched', [150, 610, 250, 630]);
        addAnnotation(test, 'elsewhere', [400, 100, 450, 120]);
        addAnnotation(test, 'above', [100, 600, 110, 640]);

        // The edit overlaps only the right end of "touched". "below" would end up on top of it if it
        // stayed an annotation; "above" is drawn after it, so it stays on top as it is.
        flattenAnnotationsUnder(test.doc, test.page, [box(220, 615, 240, 625)]);
        const doc = await roundTrip(test.doc);

        expect(painted(doc, test.names)).toEqual(['below', 'touched']);
        expect(remaining(doc)).toEqual(['elsewhere', 'above']);
    });

    it('leaves links, pop-ups, hidden or layered annotations and ones without an appearance', async () => {
        const test = await createDoc();
        const layer = test.doc.context.register(test.doc.context.obj({ Type: 'OCG', Name: PDFString.of('Layer') }));
        addAnnotation(test, 'link', [100, 600, 200, 620], { Subtype: 'Link' });
        addAnnotation(test, 'popup', [100, 600, 200, 620], { Subtype: 'Popup' });
        addAnnotation(test, 'hidden', [100, 600, 200, 620], { F: 2 });
        addAnnotation(test, 'no-view', [100, 600, 200, 620], { F: 32 });
        addAnnotation(test, 'layered', [100, 600, 200, 620], { OC: layer });
        addAnnotation(test, 'attachment', [100, 600, 200, 620], { Subtype: 'FileAttachment' });
        const square = test.doc.context.register(test.doc.context.obj({
            Type: 'Annot', Subtype: 'Square', Rect: [100, 600, 200, 620], F: 4, NM: PDFString.of('no-appearance'),
        }));
        test.page.node.addAnnot(square);

        flattenAnnotationsUnder(test.doc, test.page, [box(90, 590, 210, 630)]);
        const doc = await roundTrip(test.doc);

        expect(painted(doc, test.names)).toEqual([]);
        expect(remaining(doc)).toEqual(['link', 'popup', 'hidden', 'no-view', 'layered', 'attachment', 'no-appearance']);
    });

    it('removes the pop-up of a painted comment', async () => {
        const test = await createDoc();
        const note = addAnnotation(test, 'note', [100, 600, 120, 620], { Subtype: 'Text' });
        const popup = test.doc.context.register(test.doc.context.obj({
            Type: 'Annot', Subtype: 'Popup', Rect: [300, 500, 500, 600], Parent: note, NM: PDFString.of('popup'),
        }));
        test.doc.context.lookup(note, PDFDict).set(PDFName.of('Popup'), popup);
        test.page.node.addAnnot(popup);

        flattenAnnotationsUnder(test.doc, test.page, [box(90, 590, 130, 630)]);
        const doc = await roundTrip(test.doc);

        expect(painted(doc, test.names)).toEqual(['note']);
        expect(remaining(doc)).toEqual([]);
    });

    it('paints the appearance of the current state', async () => {
        const test = await createDoc();
        const on = addAppearance(test, 'state-on');
        const off = addAppearance(test, 'state-off');
        addAnnotation(test, 'check', [100, 600, 120, 620], {
            Subtype: 'Widget',
            AP: { N: { Yes: on, Off: off } },
            AS: 'Off',
        });
        addAnnotation(test, 'no-state', [100, 600, 120, 620], {
            Subtype: 'Widget',
            AP: { N: { Yes: on, Off: off } },
        });

        flattenAnnotationsUnder(test.doc, test.page, [box(90, 590, 130, 630)]);
        const doc = await roundTrip(test.doc);

        expect(painted(doc, test.names)).toEqual(['state-off']);
        expect(remaining(doc)).toEqual(['no-state']);
    });

    it('gives an appearance the form type it needs to be painted from the page', async () => {
        const test = await createDoc();
        addAnnotation(test, 'stamp', [100, 600, 200, 620], {
            AP: { N: addAppearance(test, 'bare', { Type: undefined, Subtype: undefined }) },
        });

        flattenAnnotationsUnder(test.doc, test.page, [box(90, 590, 210, 630)]);
        const doc = await roundTrip(test.doc);

        const [ref] = [...test.names.entries()].filter(([, name]) => name === 'bare').map(([number]) => number);
        const stream = doc.context.enumerateIndirectObjects()
            .find(([candidate]) => candidate.objectNumber === ref)?.[1] as PDFRawStream;
        expect(stream.dict.get(PDFName.of('Subtype'))).toBe(PDFName.of('Form'));
        expect(painted(doc, test.names)).toEqual(['bare']);
    });
});

describe('flattenAnnotationsUnder with form fields', () => {
    const fieldNames = (doc: PDFDocument): string[] => doc.getForm().getFields().map((field) => field.getName());

    it('takes a painted field out of the form and keeps the others', async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([612, 792]);
        const form = doc.getForm();
        const ssn = form.createTextField('ssn');
        ssn.setText('SSN 123-45-6789');
        ssn.addToPage(page, { x: 100, y: 600, width: 300, height: 30 });
        const keep = form.createTextField('keep');
        keep.setText('KEEP ME');
        keep.addToPage(page, { x: 100, y: 500, width: 300, height: 30 });

        flattenAnnotationsUnder(doc, page, [box(95, 595, 405, 635)]);
        const output = await PDFDocument.load(await doc.save({ updateFieldAppearances: false }));

        expect(fieldNames(output)).toEqual(['keep']);
        expect(output.getForm().getTextField('keep').getText()).toBe('KEEP ME');
        const annots = output.context.lookup(output.getPages()[0].node.get(PDFName.of('Annots')), PDFArray);
        expect(annots.size()).toBe(1);
        expect(pageContent(output)).toMatch(/\/\S+ Do/);
    });

    it('keeps a radio group when only one of its buttons is painted', async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([612, 792]);
        const radio = doc.getForm().createRadioGroup('choice');
        radio.addOptionToPage('a', page, { x: 100, y: 600, width: 20, height: 20 });
        radio.addOptionToPage('b', page, { x: 300, y: 600, width: 20, height: 20 });
        radio.select('b');

        flattenAnnotationsUnder(doc, page, [box(95, 595, 125, 625)]);
        const output = await PDFDocument.load(await doc.save({ updateFieldAppearances: false }));

        expect(fieldNames(output)).toEqual(['choice']);
        expect(output.getForm().getRadioGroup('choice').acroField.getWidgets()).toHaveLength(1);
        expect(output.getForm().getRadioGroup('choice').getSelected()).toBe('b');
    });

    it('drops parent fields that are left without widgets', async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([612, 792]);
        const form = doc.getForm();
        const name = form.createTextField('person.name');
        name.setText('Asha');
        name.addToPage(page, { x: 100, y: 600, width: 200, height: 20 });
        const city = form.createTextField('address.city');
        city.setText('Pune');
        city.addToPage(page, { x: 100, y: 400, width: 200, height: 20 });

        flattenAnnotationsUnder(doc, page, [box(95, 595, 305, 625)]);
        const output = await PDFDocument.load(await doc.save({ updateFieldAppearances: false }));

        expect(fieldNames(output)).toEqual(['address.city']);
        const acroForm = output.context.lookup(output.catalog.get(PDFName.of('AcroForm')), PDFDict);
        expect(output.context.lookup(acroForm.get(PDFName.of('Fields')), PDFArray).size()).toBe(1);
    });

    it('drops the XFA copy of a form once it paints one of its fields', async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([612, 792]);
        const form = doc.getForm();
        const ssn = form.createTextField('ssn');
        ssn.setText('SSN 123-45-6789');
        ssn.addToPage(page, { x: 100, y: 600, width: 300, height: 30 });
        form.acroForm.dict.set(PDFName.of('XFA'), doc.context.register(doc.context.stream('<xdp:xdp/>')));

        flattenAnnotationsUnder(doc, page, [box(400, 100, 500, 200)]);
        expect(form.acroForm.dict.has(PDFName.of('XFA'))).toBe(true);

        flattenAnnotationsUnder(doc, page, [box(95, 595, 405, 635)]);
        expect(form.acroForm.dict.has(PDFName.of('XFA'))).toBe(false);
    });
});

describe('appearancePlacement', () => {
    it('moves an appearance onto its rectangle', () => {
        expect(appearancePlacement(box(100, 600, 200, 620), [0, 0, 100, 20], [1, 0, 0, 1, 0, 0]))
            .toEqual([1, 0, 0, 1, 100, 600]);
    });

    it('allows for a bounding box that does not start at the origin', () => {
        expect(appearancePlacement(box(100, 600, 200, 620), [10, 10, 110, 30], [1, 0, 0, 1, 0, 0]))
            .toEqual([1, 0, 0, 1, 90, 590]);
    });

    it('scales an appearance to fill its rectangle', () => {
        expect(appearancePlacement(box(100, 600, 300, 640), [10, 10, 110, 30], [1, 0, 0, 1, 0, 0]))
            .toEqual([2, 0, 0, 2, 80, 580]);
    });

    it('fits a rotated appearance by the box its matrix turns it into', () => {
        // A quarter turn makes the 100 x 20 box 20 wide and 100 tall, from x -20 to 0.
        expect(appearancePlacement(box(100, 600, 120, 700), [0, 0, 100, 20], [0, 1, -1, 0, 0, 0]))
            .toEqual([1, 0, 0, 1, 120, 600]);
    });

    it('only moves an appearance whose box has no area', () => {
        expect(appearancePlacement(box(100, 600, 200, 620), [0, 0, 100, 0], [1, 0, 0, 1, 0, 0]))
            .toEqual([1, 0, 0, 1, 100, 600]);
    });
});
