// Files for the browser tests, made here so that the repository holds no binary samples.
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, PDFName, StandardFonts, rgb } from '@cantoo/pdf-lib';
import * as docx from 'docx';
import JSZip from 'jszip';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PptxGenJS from 'pptxgenjs';

import { srgbProfile } from '../lib/srgbProfile.ts';

const LINES = ['The harbour office opens at eight.', 'Permits cost 40 dollars and last one year.', 'Call Dana Whitfield on 555 0142 for questions.', 'Boats longer than twelve metres need a pilot.'];

const report = async (lines, pages = 3) => {
    const doc = await PDFDocument.create();
    const [plain, bold] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
    for (let index = 0; index < pages; index += 1) {
        const page = doc.addPage([595, 842]);
        page.drawText(`Chapter ${index + 1}: Harbour rules`, { x: 60, y: 760, size: 24, font: bold });
        lines.forEach((line, row) => page.drawText(line, { x: 60, y: 710 - (row * 22), size: 12, font: plain }));
        ['Item', 'Price', 'Pilot', '40', 'Berth', '95'].forEach((cell, at) => page.drawText(cell, { x: 70 + ((at % 2) * 150), y: 560 - (Math.floor(at / 2) * 24), size: 12, font: plain }));
        for (let row = 0; row < 4; row += 1) page.drawLine({ start: { x: 60, y: 578 - (row * 24) }, end: { x: 360, y: 578 - (row * 24) }, thickness: 1 });
        [60, 210, 360].forEach((x) => page.drawLine({ start: { x, y: 578 }, end: { x, y: 506 }, thickness: 1 }));
        page.drawRectangle({ x: 400, y: 100, width: 120, height: 80, color: rgb(0.1, 0.3, 0.7) });
    }
    return doc;
};

const pageCanvas = (lines) => {
    const canvas = createCanvas(1240, 1754);
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, 1240, 1754);
    pen.fillStyle = '#111';
    pen.font = 'bold 64px Arial';
    pen.fillText('Harbour rules', 120, 220);
    pen.font = '38px Arial';
    lines.forEach((line, row) => pen.fillText(line, 120, 340 + (row * 90)));
    return canvas;
};

const photo = () => {
    const canvas = createCanvas(1500, 2000);
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#4a3b2e';
    pen.fillRect(0, 0, 1500, 2000);
    pen.setTransform(0.95, 0.08, -0.06, 0.95, 200, 80);
    pen.drawImage(pageCanvas(LINES), 0, 0);
    return canvas.toBuffer('image/jpeg', 90);
};

/** Eight pages as a scanner saves them: JPEG at 300 dpi, with an orange field at the top left. Every second one has a colour profile. */
const scans = async () => {
    const doc = await PDFDocument.create();
    const profile = doc.context.register(doc.context.flateStream(srgbProfile(), { N: 3 }));
    for (let index = 0; index < 8; index += 1) {
        const canvas = createCanvas(2480, 3508);
        const pen = canvas.getContext('2d');
        pen.drawImage(pageCanvas([`Page ${index + 1}`, ...LINES]), 0, 0, 2480, 3508);
        pen.fillStyle = 'rgb(230 120 20)';
        pen.fillRect(120, 120, 500, 300);
        const picture = await doc.embedJpg(canvas.toBuffer('image/jpeg', 80));
        doc.addPage([595, 842]).drawImage(picture, { x: 0, y: 0, width: 595, height: 842 });
        await picture.embed();
        if (index % 2) doc.context.lookup(picture.ref).dict.set(PDFName.of('ColorSpace'), doc.context.obj(['ICCBased', profile]));
    }
    return doc.save();
};

const sheet = async () => {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    zip.file('xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/></sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
    zip.file('xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${[['Item', 'Price'], ['Pilot', 40], ['Berth', 95]].map((row, at) => `<row r="${at + 1}">${row.map((value) => (typeof value === 'number' ? `<c><v>${value}</v></c>` : `<c t="inlineStr"><is><t>${value}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`);
    return zip.generateAsync({ type: 'nodebuffer' });
};

const form = async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const fields = doc.getForm();
    page.drawText('Berth request', { x: 60, y: 770, size: 22, font });
    page.drawText('Name', { x: 60, y: 716, size: 12, font });
    fields.createTextField('Name').addToPage(page, { x: 160, y: 708, width: 240, height: 22 });
    page.drawText('Pilot needed', { x: 60, y: 676, size: 12, font });
    fields.createCheckBox('Pilot').addToPage(page, { x: 160, y: 672, width: 16, height: 16 });
    page.drawText('Berth', { x: 60, y: 636, size: 12, font });
    const list = fields.createDropdown('Berth');
    list.addOptions(['North', 'South']);
    list.addToPage(page, { x: 160, y: 628, width: 160, height: 22 });
    return doc.save();
};

/** Writes all samples and gives their paths by name. */
export const makeFixtures = async () => {
    const folder = join(tmpdir(), 'pdfsuite-e2e');
    await mkdir(folder, { recursive: true });
    const files = {
        report: ['report.pdf', await (await report(LINES)).save()],
        report2: ['report-2.pdf', await (await report(['The harbour office opens at nine.', LINES[1], LINES[2], 'A new line about anchors.'])).save()],
        form: ['form.pdf', await form()],
        photo: ['photo.jpg', photo()],
        picture: ['picture.png', pageCanvas(LINES).toBuffer('image/png')],
        scans: ['scans.pdf', await scans()],
        sheet: ['prices.xlsx', await sheet()],
        web: ['page.html', '<!doctype html><title>Harbour</title><style>h1{color:#014}</style><h1>Harbour rules</h1><p>The harbour office opens at eight.</p>'],
    };
    const locked = await report(LINES, 1);
    locked.encrypt({ userPassword: 'secret', ownerPassword: 'owner' });
    files.locked = ['locked.pdf', await locked.save()];
    const scanned = await PDFDocument.create();
    const image = await scanned.embedPng(files.picture[1]);
    scanned.addPage([595, 842]).drawImage(image, { x: 0, y: 0, width: 595, height: 842 });
    files.scan = ['scan.pdf', await scanned.save()];
    const { Document, HeadingLevel, Packer, Paragraph } = docx;
    files.letter = ['letter.docx', await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ text: 'Harbour rules', heading: HeadingLevel.HEADING_1 }), ...LINES.map((line) => new Paragraph(line))] }] }))];
    const deck = new PptxGenJS();
    deck.addSlide().addText('Harbour rules', { x: 1, y: 1, w: 6, h: 1, fontSize: 36 });
    files.deck = ['deck.pptx', await deck.write({ outputType: 'nodebuffer' })];
    const paths = {};
    for (const [key, [name, bytes]] of Object.entries(files)) {
        paths[key] = join(folder, name);
        await writeFile(paths[key], bytes);
    }
    return paths;
};
