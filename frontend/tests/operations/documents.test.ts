import JSZip from 'jszip';
import { PDFDocument, degrees, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { createCanvas, encodeCanvas, get2d, prepareCanvas } from '@/lib/canvas';
import { readFormFields } from '@/lib/formFields';
import { csvToXlsx, fitWorksheet, parseCsv, scriptsInFile } from '@/lib/officeFiles';
import { findCorners } from '@/lib/scan';
import * as compare from '@/service/operations/compare';
import * as edit from '@/service/operations/edit';
import * as forms from '@/service/operations/forms';
import * as scan from '@/service/operations/scan-to-pdf';
import * as sign from '@/service/operations/sign';

import { asFile, makePdf, only, pixelAt, quiet, textOf } from './helpers';

const formPdf = async (rotate = 0): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 600]);
    page.setRotation(degrees(rotate));
    const form = doc.getForm();
    form.createTextField('person.full_name').addToPage(page, { x: 40, y: 500, width: 200, height: 24 });
    form.createCheckBox('agree').addToPage(page, { x: 40, y: 450, width: 16, height: 16 });
    const plan = form.createRadioGroup('plan');
    plan.addOptionToPage('Basic', page, { x: 40, y: 400, width: 16, height: 16 });
    plan.addOptionToPage('Pro', page, { x: 90, y: 400, width: 16, height: 16 });
    const country = form.createDropdown('country');
    country.addOptions(['India', 'Japan']);
    country.addToPage(page, { x: 40, y: 350, width: 120, height: 20 });
    return doc.save();
};

describe('forms', () => {
    it('reads fields with their place and choices', async () => {
        const fields = readFormFields(await PDFDocument.load(await formPdf()));
        expect(fields.map(({ name, label, kind }) => [name, label, kind])).toEqual([['person.full_name', 'full name', 'text'], ['agree', 'agree', 'checkbox'], ['plan', 'plan', 'radio'], ['country', 'country', 'dropdown']]);
        expect(fields[2].widgets.map((widget) => widget.option)).toEqual(['Basic', 'Pro']);
        expect(fields[0].widgets[0].x).toBeCloseTo(0.1, 2);
        expect(fields[0].widgets[0].y).toBeCloseTo((600 - 524) / 600, 2);
    });

    it('fills in values, also in other scripts, and keeps the form', async () => {
        const values = { 'person.full_name': 'अमित Zoë', agree: true, plan: 'Pro', country: 'Japan' };
        const { outputs, facts } = await forms.run([asFile(await formPdf())], { ...forms.DEFAULT_FORMS_OPTIONS, values }, quiet);
        const fields = readFormFields(await PDFDocument.load(only(outputs)));
        expect(fields.map((field) => field.value)).toEqual(['अमित Zoë', true, 'Pro', 'Japan']);
        expect(facts?.[0].value).toBe('4');
    });

    it('flattens into page content', async () => {
        const { outputs } = await forms.run([asFile(await formPdf())], { ...forms.DEFAULT_FORMS_OPTIONS, values: { 'person.full_name': 'Zoë Lim' }, flatten: true }, quiet);
        expect((await PDFDocument.load(only(outputs))).getForm().getFields()).toHaveLength(0);
        expect((await textOf(only(outputs)))[0]).toContain('Zoë Lim');
    });

    it('adds new fields where they were drawn', async () => {
        const place = { page: 0, x: 0.1, y: 0.1, width: 0.5, height: 0.05 };
        for (const rotate of [0, 90]) {
            const { outputs } = await forms.run([asFile(await makePdf(['Form'], { rotate }))], { ...forms.DEFAULT_FORMS_OPTIONS, add: [
                { kind: 'text', name: 'City', ...place }, { kind: 'text', name: 'City', ...place, y: 0.2 }, { kind: 'radio', name: 'Size', options: ['S', 'M'], ...place, y: 0.3 },
            ] }, quiet);
            const fields = readFormFields(await PDFDocument.load(only(outputs)));
            expect(fields.map((field) => field.name)).toEqual(['City', 'City 2', 'Size']);
            expect(fields[0].widgets[0].x).toBeCloseTo(0.1, 1);
            expect(fields[0].widgets[0].y).toBeCloseTo(0.1, 1);
        }
    });
});

describe('edit and sign', () => {
    it('writes text and pictures on the page', async () => {
        await prepareCanvas();
        const canvas = createCanvas(20, 20);
        const pen = get2d(canvas);
        pen.fillStyle = '#ff0000';
        pen.fillRect(0, 0, 20, 20);
        const images = { ink: { mime: 'image/png' as const, bytes: await encodeCanvas(canvas, 'image/png') } };
        const base = { pageIndex: 0, rotation: 0, opacity: 1 };
        const text = { ...base, id: 'a', kind: 'text' as const, x: 50, y: 300, width: 200, height: 30, content: 'Approved', fontSize: 18, color: '#000000', align: 'left' as const, bold: false };
        const image = { ...base, id: 'b', kind: 'image' as const, x: 100, y: 400, width: 100, height: 100, imageId: 'ink' };
        const edited = await edit.run([asFile(await makePdf(['Hello']))], { overlays: [text], images: {} }, quiet);
        expect((await textOf(only(edited.outputs)))[0]).toContain('Approved');
        const signed = await sign.run([asFile(await makePdf(['Hello']))], { overlays: [text, image], images }, quiet);
        expect(signed.outputs[0].filename).toBe('sample-signed.pdf');
        await expect(sign.run([asFile(await makePdf(['Hello']))], sign.DEFAULT_SIGN_OPTIONS, quiet)).rejects.toThrow(/Place a signature/);
    });
});

describe('compare', () => {
    it('lists what was added, removed and changed', async () => {
        const { details, outputs } = await compare.run([
            asFile(await makePdf(['Pay 100 euro soon', 'Same page']), 'a.pdf'), asFile(await makePdf(['Pay 250 euro soon please', 'Same page']), 'b.pdf'),
        ], compare.DEFAULT_COMPARE_OPTIONS, quiet);
        const { changes, visual } = details as compare.CompareDetails;
        expect(changes.map(({ kind, before, after }) => [kind, before, after])).toEqual([['changed', '100', '250'], ['added', '', 'please']]);
        expect(changes[0].beforeBoxes[0].x).toBeGreaterThan(0.2);
        // The new words also look different, but they are in the list of text changes already.
        expect(visual).toEqual([]);
        expect((await textOf(only(outputs)))[0]).toContain('Before: a.pdf');
    });

    it('finds a picture that changed while the text stayed the same', async () => {
        const withBox = async (red: number) => {
            const doc = await PDFDocument.load(await makePdf(['Same words']));
            doc.getPage(0).drawRectangle({ x: 100, y: 100, width: 120, height: 80, color: rgb(red, 0.2, 0.6) });
            return doc.save();
        };
        const { details } = await compare.run([asFile(await withBox(0)), asFile(await withBox(1))], compare.DEFAULT_COMPARE_OPTIONS, quiet);
        const { changes, visual } = details as compare.CompareDetails;
        expect(changes).toEqual([]);
        expect(visual[0].boxes[0].y).toBeCloseTo((600 - 180) / 600, 1);
    });

    it('finds nothing in equal files and works on turned pages', async () => {
        const one = await makePdf(['Equal'], { rotate: 90 });
        const { facts, outputs } = await compare.run([asFile(one), asFile(one)], compare.DEFAULT_COMPARE_OPTIONS, quiet);
        expect(facts?.[0].value).toBe('No differences');
        expect((await textOf(only(outputs)))[0]).toContain('Equal');
    });
});

/** A sheet lying at an angle on a dark desk. */
const paperPhoto = async (): Promise<Uint8Array> => {
    await prepareCanvas();
    const canvas = createCanvas(800, 1000);
    const pen = get2d(canvas);
    pen.fillStyle = '#4a3a2c';
    pen.fillRect(0, 0, 800, 1000);
    pen.fillStyle = '#d8d4c8';
    pen.beginPath();
    pen.moveTo(120, 100); pen.lineTo(680, 140); pen.lineTo(720, 900); pen.lineTo(80, 860);
    pen.fill();
    pen.fillStyle = '#222222';
    pen.fillRect(300, 400, 200, 60);
    return encodeCanvas(canvas, 'image/png');
};

describe('scan', () => {
    it('finds the corners of the sheet', async () => {
        const blob = new Blob([await paperPhoto() as BlobPart], { type: 'image/png' });
        const corners = await scan.detectCorners(blob);
        const expected = [[120, 100], [680, 140], [720, 900], [80, 860]];
        corners.forEach(({ x, y }, index) => {
            expect(Math.abs((x * 800) - expected[index][0])).toBeLessThan(14);
            expect(Math.abs((y * 1000) - expected[index][1])).toBeLessThan(14);
        });
    });

    it('keeps the whole photo when there is no sheet', () => {
        const data = new Uint8ClampedArray(100 * 100 * 4).map((_, index) => (index * 7919) % 255);
        expect(findCorners({ data, width: 100, height: 100 })).toBeNull();
    });

    it.each(['color', 'gray', 'bw'] as const)('makes white paper with dark ink in %s', async (filter) => {
        const { outputs } = await scan.run([asFile(await paperPhoto(), 'page.png', 'image/png')], { ...scan.DEFAULT_SCAN_OPTIONS, filter }, quiet);
        const doc = await PDFDocument.load(only(outputs));
        expect(doc.getPageCount()).toBe(1);
        expect(doc.getPage(0).getSize()).toEqual({ width: 595.28, height: 841.89 });
        if (filter === 'bw') expect((await pixelAt(only(outputs), 0.2, 0.2))[0]).toBeGreaterThan(200);
    });
});

describe('office files', () => {
    it('finds the scripts that need a font', async () => {
        const zip = new JSZip();
        zip.file('word/document.xml', '<w:t>வணக்கம் and 日本</w:t>');
        expect(await scriptsInFile(await zip.generateAsync({ type: 'uint8array' }), 'a.docx')).toEqual(['sc', 'tamil']);
        expect(await scriptsInFile(new TextEncoder().encode('{\\rtf1 \\u2349?\\u2350?}'), 'a.rtf')).toEqual(['devanagari']);
        expect(await scriptsInFile(new TextEncoder().encode('plain'), 'a.txt')).toEqual([]);
    });

    it('fits sheets to the page width', () => {
        const wide = { fit: 'width', orientation: 'landscape' } as const;
        expect(fitWorksheet('<worksheet xmlns="x"><sheetData/><drawing r:id="r1"/></worksheet>', wide))
            .toBe('<worksheet xmlns="x"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetData/><pageSetup fitToWidth="1" fitToHeight="0" orientation="landscape"/><drawing r:id="r1"/></worksheet>');
        const kept = fitWorksheet('<worksheet><sheetPr codeName="S"><tabColor rgb="FF"/></sheetPr><pageMargins left="1"/><pageSetup paperSize="9" scale="80" orientation="portrait" r:id="r2"/></worksheet>', { fit: 'page', orientation: 'keep' });
        expect(kept).toBe('<worksheet><sheetPr codeName="S"><tabColor rgb="FF"/><pageSetUpPr fitToPage="1"/></sheetPr><pageMargins left="1"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"/></worksheet>');
    });

    it('reads CSV with quotes and other separators', async () => {
        expect(parseCsv('\ufeffa;b\r\n"x;1";"say ""hi"""\r\n')).toEqual([['a', 'b'], ['x;1', 'say "hi"']]);
        const zip = await JSZip.loadAsync(await csvToXlsx(new TextEncoder().encode('id,zip\n1,00420'), 'list.csv'));
        expect(Object.keys(zip.files)).toContain('xl/worksheets/sheet1.xml');
    });
});
