import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFStream, PDFString, StandardFonts, rgb, type PDFField, type PDFPage, type PDFRef } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { stripText } from '@/lib/stripText';
import * as edit from '@/service/operations/edit';
import * as forms from '@/service/operations/forms';
import { DEFAULT_WATERMARK_OPTIONS } from '@/service/operations/options';
import * as protect from '@/service/operations/protect';
import * as sign from '@/service/operations/sign';
import * as unlock from '@/service/operations/unlock';
import * as watermark from '@/service/operations/watermark';

import { asFile, makePdf, only, pixelAt, quiet, textOf } from './helpers';

const name = PDFName.of;

const widgetOf = (field: PDFField): PDFDict => field.acroField.getWidgets()[0].dict;

/** The pictures of a check box by state, such as Yes and Off. */
const picturesOf = (field: PDFField): PDFDict => widgetOf(field).lookup(name('AP'), PDFDict).lookup(name('N'), PDFDict);

/** A signature field, with a certificate-based signature in it when `signed`. */
const addSignatureField = (doc: PDFDocument, page: PDFPage, signed: boolean): PDFRef => {
    const { context } = doc;
    const field = context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: [200, 100, 350, 140], F: 4, P: page.ref });
    field.set(name('T'), PDFString.of('Signature1'));
    if (signed) field.set(name('V'), context.register(context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 100, 200, 100], Contents: PDFHexString.of('00ff') })));
    const ref = context.register(field);
    page.node.addAnnot(ref);
    doc.catalog.getOrCreateAcroForm().addField(ref);
    return ref;
};

const annotationsOf = (doc: PDFDocument, page = 0): PDFDict[] =>
    (doc.getPage(page).node.Annots()?.asArray() ?? []).map((item) => doc.context.lookup(item, PDFDict));

const lock = async (doc: PDFDocument, values: forms.FormsOptions['values'] = {}): Promise<Uint8Array> =>
    only((await forms.run([asFile(await doc.save({ updateFieldAppearances: false }))], { ...forms.DEFAULT_FORMS_OPTIONS, values, flatten: true }, quiet)).outputs);

describe('locking the answers of a form', () => {
    const start = async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([400, 600]);
        return { doc, page, form: doc.getForm() };
    };

    it('works with boxes that have no picture for "not ticked" and with empty signature fields', async () => {
        const { doc, page, form } = await start();
        const city = form.createTextField('city');
        city.addToPage(page, { x: 40, y: 500, width: 200, height: 24 });
        const place = { x: 40, width: 40, height: 40, borderWidth: 0, backgroundColor: rgb(1, 0, 0) };
        for (const [label, y] of [['agree', 400], ['refuse', 300]] as const) {
            const box = form.createCheckBox(label);
            box.addToPage(page, { ...place, y });
            picturesOf(box).delete(name('Off'));
        }
        addSignatureField(doc, page, false);

        const locked = await lock(doc, { city: 'Pune', agree: true });
        expect((await textOf(locked))[0]).toContain('Pune');
        expect(await pixelAt(locked, 44 / 400, (600 - 404) / 600)).toEqual([255, 0, 0]);
        expect(await pixelAt(locked, 44 / 400, (600 - 304) / 600)).toEqual([255, 255, 255]);
        const result = await PDFDocument.load(locked);
        expect(annotationsOf(result)).toEqual([]);
        expect(result.getForm().getFields()).toEqual([]);
    });

    it('does not draw hidden fields, and drops them', async () => {
        const { doc, page, form } = await start();
        for (const [label, flags] of [['shown', 4], ['hidden', 2], ['unseen', 32]] as const) {
            const field = form.createTextField(label);
            field.setText(`${label} answer`);
            field.addToPage(page, { x: 40, y: 500 - (flags * 10), width: 200, height: 24 });
            widgetOf(field).set(name('F'), doc.context.obj(flags));
        }
        form.updateFieldAppearances();

        const locked = await lock(doc);
        expect(await textOf(locked)).toEqual(['shown answer']);
        const left = (await PDFDocument.load(locked)).context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFDict && object.has(name('FT')));
        expect(left).toEqual([]);
    });

    it('draws answers that the file holds without a picture', async () => {
        const { doc, page, form } = await start();
        const city = form.createTextField('city');
        city.addToPage(page, { x: 40, y: 500, width: 200, height: 24 });
        widgetOf(city).delete(name('AP'));
        city.acroField.dict.set(name('V'), PDFHexString.fromText('Köln'));
        const box = form.createCheckBox('agree');
        box.addToPage(page, { x: 40, y: 400, width: 40, height: 40, borderWidth: 0, backgroundColor: rgb(1, 0, 0) });
        picturesOf(box).delete(name('Off'));
        // Ticked by a program that writes only the value.
        box.acroField.dict.set(name('V'), name('Yes'));

        const locked = await lock(doc);
        expect(await textOf(locked)).toEqual([expect.stringContaining('Köln')]);
        expect(await pixelAt(locked, 44 / 400, (600 - 404) / 600)).toEqual([255, 0, 0]);
    });

    it('shows what was typed into a hidden field', async () => {
        const { doc, page, form } = await start();
        for (const label of ['other', 'secret']) {
            const field = form.createTextField(label);
            field.setText(`${label} before`);
            field.addToPage(page, { x: 40, y: label === 'other' ? 500 : 400, width: 200, height: 24 });
            widgetOf(field).set(name('F'), doc.context.obj(2));
        }
        expect(await textOf(await lock(doc, { other: 'typed answer' }))).toEqual(['typed answer']);
    });

    it('draws the answer again when the file says its pictures are old', async () => {
        const { doc, page, form } = await start();
        const city = form.createTextField('city');
        city.addToPage(page, { x: 40, y: 500, width: 200, height: 24 });
        city.setText('Mumbai');
        form.updateFieldAppearances();
        city.acroField.dict.set(name('V'), PDFHexString.fromText('Pune'));
        form.acroForm.dict.set(name('NeedAppearances'), doc.context.obj(true));
        expect(await textOf(await lock(doc))).toEqual(['Pune']);
    });

    it('leaves a tick that viewers show although the value has another name', async () => {
        const { doc, page, form } = await start();
        const box = form.createCheckBox('agree');
        box.addToPage(page, { x: 40, y: 400, width: 40, height: 40, borderWidth: 0, backgroundColor: rgb(1, 0, 0) });
        picturesOf(box).delete(name('Off'));
        box.check();
        box.acroField.dict.set(name('V'), name('On'));
        expect(await pixelAt(await lock(doc), 44 / 400, (600 - 404) / 600)).toEqual([255, 0, 0]);
    });

    it('keeps a layer to its own field when fields share a picture', async () => {
        const { doc, page, form } = await start();
        const { context } = doc;
        const off = context.register(context.obj({ Type: 'OCG', Name: PDFString.of('Notes') }));
        doc.catalog.set(name('OCProperties'), context.obj({ OCGs: [off], D: { OFF: [off] } }));
        const [plain, layered] = [500, 400].map((y) => {
            const box = form.createCheckBox(`box ${y}`);
            box.addToPage(page, { x: 40, y, width: 40, height: 40, borderWidth: 0, backgroundColor: rgb(1, 0, 0) });
            box.check();
            return box;
        });
        picturesOf(layered).set(name('Yes'), picturesOf(plain).get(name('Yes'))!);
        widgetOf(layered).set(name('OC'), off);

        const locked = await lock(doc);
        expect(await pixelAt(locked, 44 / 400, (600 - 504) / 600)).toEqual([255, 0, 0]);
        expect(await pixelAt(locked, 44 / 400, (600 - 404) / 600)).toEqual([255, 255, 255]);
    });

    it('keeps the layer of a field and leaves comments alone', async () => {
        const { doc, page, form } = await start();
        const { context } = doc;
        const off = context.register(context.obj({ Type: 'OCG', Name: PDFString.of('Notes') }));
        doc.catalog.set(name('OCProperties'), context.obj({ OCGs: [off], D: { OFF: [off] } }));
        for (const [label, y] of [['plain', 500], ['layered', 400]] as const) {
            const field = form.createTextField(label);
            field.addToPage(page, { x: 40, y, width: 200, height: 24, borderWidth: 0, backgroundColor: rgb(1, 0, 0) });
            if (label === 'layered') widgetOf(field).set(name('OC'), off);
        }
        page.node.addAnnot(context.register(context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [50, 505, 70, 520], Contents: PDFString.of('Check this') })));

        const locked = await lock(doc);
        expect(await pixelAt(locked, 200 / 400, (600 - 510) / 600)).toEqual([255, 0, 0]);
        expect(await pixelAt(locked, 200 / 400, (600 - 410) / 600)).toEqual([255, 255, 255]);
        expect(annotationsOf(await PDFDocument.load(locked)).map((dict) => dict.get(name('Subtype')))).toEqual([name('Text')]);
    });
});

describe('Adobe LiveCycle forms', () => {
    it('are refused with the reason, also when fields were added', async () => {
        const doc = await PDFDocument.load(await makePdf(['Please wait']));
        doc.catalog.getOrCreateAcroForm().dict.set(name('XFA'), doc.context.register(doc.context.stream('<xdp:xdp/>')));
        const file = asFile(await doc.save());
        await expect(forms.run([file], forms.DEFAULT_FORMS_OPTIONS, quiet)).rejects.toThrow(/LiveCycle/);
        const add = [{ kind: 'text' as const, name: 'City', page: 0, x: 0.1, y: 0.1, width: 0.5, height: 0.05 }];
        await expect(forms.run([file], { ...forms.DEFAULT_FORMS_OPTIONS, add }, quiet)).rejects.toThrow(/LiveCycle/);
    });

    it('can be filled in when they also have normal fields', async () => {
        const doc = await PDFDocument.create();
        doc.getForm().createTextField('city').addToPage(doc.addPage([400, 600]), { x: 40, y: 500, width: 200, height: 24 });
        doc.catalog.getOrCreateAcroForm().dict.set(name('XFA'), doc.context.register(doc.context.stream('<xdp:xdp/>')));
        const { facts } = await forms.run([asFile(await doc.save())], { ...forms.DEFAULT_FORMS_OPTIONS, values: { city: 'Pune' } }, quiet);
        expect(facts?.[0].value).toBe('1');
    });
});

describe('changing a line in a drawing that is used more than once', () => {
    /** Pages that all draw one shared letterhead, at the given heights. The address is in a drawing inside it. */
    const letters = async (heights: number[][]): Promise<Uint8Array> => {
        const doc = await PDFDocument.create();
        const { context } = doc;
        const font = (await doc.embedFont(StandardFonts.Helvetica)).ref;
        const form = (content: string, resources: Record<string, Record<string, PDFRef>>) => context.register(context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 100], Resources: context.obj(resources) }));
        const address = form('BT /F1 12 Tf 50 20 Td (Old street 1) Tj ET', { Font: { F1: font } });
        const head = form('BT /F1 12 Tf 50 60 Td (Company) Tj ET /Address Do', { Font: { F1: font }, XObject: { Address: address } });
        const resources = context.register(context.obj({ XObject: { Head: head } }));
        for (const places of heights) {
            const page = doc.addPage([400, 600]);
            page.node.set(name('Resources'), resources);
            page.node.set(name('Contents'), context.register(context.stream(places.map((y) => `q 1 0 0 1 0 ${y} cm /Head Do Q`).join('\n'))));
        }
        return doc.save();
    };

    const removeAddress = async (source: Uint8Array): Promise<string[]> => {
        // The address of the letterhead at height 500, seen from the top left.
        const removed = [{ page: 0, x: 50, y: 600 - 532, width: 80, height: 14 }];
        return textOf(only((await edit.run([asFile(source)], { overlays: [], images: {}, removed }, quiet)).outputs));
    };

    it('leaves the other pages as they were', async () => {
        expect(await removeAddress(await letters([[500], [500], [500]]))).toEqual(['Company', 'Company Old street 1', 'Company Old street 1']);
    });

    it('makes one copy for pages that lose the same text', async () => {
        const doc = await PDFDocument.load(await letters([[500], [500], [500]]));
        const drawings = () => doc.context.enumerateIndirectObjects().filter(([, object]) => object instanceof PDFStream && object.dict.get(name('Subtype')) === name('Form')).length;
        const before = drawings();
        for (const page of doc.getPages()) stripText(doc, page, (_x, y) => y > 540);
        expect(drawings()).toBe(before + 2);
        expect(await textOf(await doc.save())).toEqual(['Company', 'Company', 'Company']);
    });

    it('reads drawings without text only once', async () => {
        const doc = await PDFDocument.create();
        const { context } = doc;
        const form = (content: string, inner?: PDFRef) => context.register(context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 100], Resources: context.obj(inner ? { XObject: { Inner: inner } } : {}) }));
        // Each level draws the one below twenty times.
        let drawing = form('0 0 m 9 9 l S');
        for (let level = 0; level < 6; level += 1) drawing = form('/Inner Do '.repeat(20), drawing);
        const page = doc.addPage([400, 600]);
        page.node.set(name('Resources'), context.obj({ XObject: { Inner: drawing } }));
        page.node.set(name('Contents'), context.register(context.stream('/Inner Do')));
        const started = performance.now();
        stripText(doc, page);
        expect(performance.now() - started).toBeLessThan(1000);
    });

    it('leaves the other places on the same page as they were', async () => {
        expect(await removeAddress(await letters([[500, 300, 100]]))).toEqual(['Company Company Old street 1 Company Old street 1']);
    });
});

describe('a watermark behind the text', () => {
    it('leaves stamps and form fields where they are', async () => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([400, 600]);
        page.drawRectangle({ x: 0, y: 0, width: 400, height: 600, color: rgb(1, 1, 0) });
        const field = doc.getForm().createTextField('city');
        field.setText('Pune');
        field.addToPage(page, { x: 100, y: 280, width: 200, height: 40, backgroundColor: rgb(1, 0, 0) });
        const source = asFile(await doc.save());

        const mark = async (layer: 'over' | 'under') => only((await watermark.run([source], { ...DEFAULT_WATERMARK_OPTIONS, layer, placement: 'tile' }, quiet)).outputs);
        const under = await mark('under');
        expect(await pixelAt(under, 290 / 400, 0.5)).toEqual([255, 0, 0]);
        expect((await PDFDocument.load(under)).getForm().getTextField('city').getText()).toBe('Pune');
        // Above the text the mark has to cover the field, so there it becomes part of the page.
        expect((await PDFDocument.load(await mark('over'))).getForm().getFields()).toEqual([]);
    });
});

describe('PDFs with a digital signature', () => {
    const contract = async (signed: boolean) => {
        const doc = await PDFDocument.load(await makePdf(['Contract']));
        doc.getForm().createTextField('city').addToPage(doc.getPage(0), { x: 40, y: 300, width: 200, height: 24 });
        addSignatureField(doc, doc.getPage(0), signed);
        return asFile(await doc.save());
    };
    const overlays = [{ id: 'a', kind: 'rect' as const, pageIndex: 0, x: 50, y: 100, width: 50, height: 50, rotation: 0, opacity: 1, stroke: '#000000', fill: null, strokeWidth: 1 }];
    const values = { city: 'Pune' };

    it.each([
        ['Sign', (file: ReturnType<typeof asFile>) => sign.run([file], { overlays, images: {} }, quiet)],
        ['Edit', (file: ReturnType<typeof asFile>) => edit.run([file], { overlays, images: {} }, quiet)],
        ['Forms', (file: ReturnType<typeof asFile>) => forms.run([file], { ...forms.DEFAULT_FORMS_OPTIONS, values }, quiet)],
        ['Watermark', (file: ReturnType<typeof asFile>) => watermark.run([file], DEFAULT_WATERMARK_OPTIONS, quiet)],
    ])('%s says that the signature is no longer valid', async (_tool, run) => {
        expect((await run(await contract(true))).warnings).toEqual([expect.stringMatching(/digital signature/)]);
        expect((await run(await contract(false))).warnings).toEqual([]);
    });

    it('names the file when there are several', async () => {
        const { outputs, warnings } = await watermark.run([asFile(await makePdf(['Letter']), 'letter.pdf'), { ...await contract(true), name: 'contract.pdf' }], DEFAULT_WATERMARK_OPTIONS, quiet);
        expect(outputs).toHaveLength(2);
        expect(warnings).toEqual([expect.stringMatching(/^contract\.pdf: .*digital signature/)]);
    });
});

describe('protect', () => {
    it.each(['-abc', '--secret', '--', '@home', '@input.pdf', 'two words', 'पासवर्ड Zoë'])('locks with the password %s', async (password) => {
        const { outputs } = await protect.run([asFile(await makePdf(['secret']))], { ...protect.DEFAULT_PROTECT_OPTIONS, password }, quiet);
        const locked = asFile(only(outputs));
        await expect(unlock.run([locked], { passwords: { 0: `${password}x` } }, quiet)).rejects.toThrow(/incorrect|does not open/);
        const opened = await unlock.run([locked], { passwords: { 0: password } }, quiet);
        expect(await textOf(only(opened.outputs))).toEqual(['secret']);
    });
});
