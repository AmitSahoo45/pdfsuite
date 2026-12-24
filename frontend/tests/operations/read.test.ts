import { PDFDocument, PDFName, PDFNumber, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { findText } from '@/lib/findText';
import { openPdfjs } from '@/lib/pdfjs';
import { readPage } from '@/lib/pdfLayout';
import * as ocr from '@/service/operations/ocr';
import * as redact from '@/service/operations/redact';

import { asFile, makePdf, only, pixelAt, quiet, textOf } from './helpers';

describe('ocr', () => {
    it('reads the picture and writes text that can be searched', async () => {
        const { outputs, facts } = await ocr.run([asFile(await makePdf(['Invoice 4021']))], { ...ocr.DEFAULT_OCR_OPTIONS, redo: true }, quiet);
        // The page now holds its own text and the text that was read.
        expect((await textOf(only(outputs)))[0].match(/Invoice 4021/g)).toHaveLength(2);
        expect(facts?.[0].value).toBe('1');
        const doc = await openPdfjs(only(outputs));
        const items = (await (await doc.getPage(1)).getTextContent()).items.flatMap((item) => ('str' in item && item.str.trim() ? [item] : []));
        const read = items[items.length - 1];
        expect(Math.abs(read.transform[5] - 500)).toBeLessThan(6);
        await doc.destroy();
    }, 60_000);

    it('puts text in the right place on a turned page', async () => {
        const source = await PDFDocument.create();
        const font = await source.embedFont(StandardFonts.Helvetica);
        const page = source.addPage([400, 600]);
        page.drawText('Sideways', { x: 100, y: 100, size: 24, font, rotate: { type: 'degrees', angle: 90 } as never });
        page.setRotation({ type: 'degrees', angle: 90 } as never);
        const { outputs } = await ocr.run([asFile(await source.save())], { ...ocr.DEFAULT_OCR_OPTIONS, redo: true }, quiet);
        const doc = await openPdfjs(only(outputs));
        const found = await findText(doc, { terms: ['Sideways'] });
        expect(found).toHaveLength(2);
        expect(Math.abs(found[0].x - found[1].x)).toBeLessThan(0.03);
        expect(Math.abs(found[0].y - found[1].y)).toBeLessThan(0.03);
        await doc.destroy();
    }, 60_000);

    it('leaves pages with text alone', async () => {
        const { outputs, warnings } = await ocr.run([asFile(await makePdf(['This page has enough text already'], { size: [800, 600] }))], { ...ocr.DEFAULT_OCR_OPTIONS, output: 'text' }, quiet);
        expect(new TextDecoder().decode(only(outputs))).toContain('This page has enough text already');
        expect(warnings?.[0]).toMatch(/already had text/);
    });
});

const search = async (bytes: Uint8Array, options: Parameters<typeof findText>[1]) => {
    const doc = await openPdfjs(bytes);
    const found = await findText(doc, options);
    await doc.destroy();
    return found.map((match) => match.text);
};

describe('readPage', () => {
    it('measures text in points when the page counts in a larger unit', async () => {
        const source = await PDFDocument.create();
        const font = await source.embedFont(StandardFonts.Helvetica);
        const page = source.addPage([300, 400]);
        page.node.set(PDFName.of('UserUnit'), PDFNumber.of(2));
        page.drawText('The harbour opens at eight', { x: 30, y: 350, size: 8, font });
        const doc = await openPdfjs(await source.save());
        const { width, lines: [line] } = await readPage(await doc.getPage(1), 0);
        expect(width).toBe(600);
        expect(line.left).toBeCloseTo(60, 1);
        expect(line.right - line.left).toBeCloseTo(font.widthOfTextAtSize('The harbour opens at eight', 16), 0);
        await doc.destroy();
    });
});

describe('findText', () => {
    it('finds personal data and leaves other numbers', async () => {
        const bytes = await makePdf(['Mail jo@example.org', 'Card 4111 1111 1111 1111', 'Order 4111 1111 1111 1112', 'Call +44 20 7946 0958', 'On 2024-05-01 we paid 1,250.00']);
        expect(await search(bytes, { terms: [], patterns: ['email'] })).toEqual(['jo@example.org']);
        expect((await search(bytes, { terms: [], patterns: ['card'] })).map((text) => text.trim())).toEqual(['4111 1111 1111 1111']);
        expect(await search(bytes, { terms: [], patterns: ['phone'] })).toContain('+44 20 7946 0958');
        expect((await search(bytes, { terms: [], patterns: ['phone'] })).some((text) => text.includes('2024') || text.includes('1,250'))).toBe(false);
    });

    it('respects case and whole words', async () => {
        const bytes = await makePdf(['Ann and Annabel, ann']);
        expect(await search(bytes, { terms: ['ann'] })).toHaveLength(3);
        expect(await search(bytes, { terms: ['ann'], wholeWords: true })).toHaveLength(2);
        expect(await search(bytes, { terms: ['ann'], wholeWords: true, matchCase: true })).toHaveLength(1);
    });
});

describe('redact', () => {
    it('removes the text, not only its look', async () => {
        const source = await PDFDocument.load(await makePdf(['Name: Jane Roe ok', 'Untouched page']));
        source.setTitle('Jane Roe file');
        const { outputs, facts } = await redact.run([asFile(await source.save())], { ...redact.DEFAULT_REDACT_OPTIONS, terms: ['Jane Roe'] }, quiet);
        const bytes = only(outputs);
        const pages = await textOf(bytes);
        expect(pages[0]).toMatch(/^Name:/);
        expect(pages[0]).toMatch(/ok/);
        expect(pages[0]).not.toMatch(/Jane|Roe/);
        expect(pages[1]).toBe('Untouched page');
        const clean = await PDFDocument.load(bytes, { updateMetadata: false });
        expect(clean.getTitle()).toBeUndefined();
        expect(facts?.[0].value).toBe('1');
        // 'Jane Roe' starts at x 126 of 400 and stands on y 500 of 600.
        expect(await pixelAt(bytes, 0.38, 0.157)).toEqual([0, 0, 0]);
    }, 30_000);

    it('drops form values under a box', async () => {
        const source = await PDFDocument.create();
        const page = source.addPage([400, 400]);
        const field = source.getForm().createTextField('salary');
        field.setText('98765');
        field.addToPage(page, { x: 50, y: 300, width: 200, height: 30 });
        const { outputs } = await redact.run([asFile(await source.save())], { ...redact.DEFAULT_REDACT_OPTIONS, areas: { 0: [{ page: 0, x: 0.1, y: 0.1, width: 0.6, height: 0.2 }] } }, quiet);
        const clean = await PDFDocument.load(only(outputs));
        expect(clean.getForm().getFields()).toHaveLength(0);
        expect(clean.catalog.get(PDFName.of('StructTreeRoot'))).toBeUndefined();
        for (const [, object] of clean.context.enumerateIndirectObjects()) expect(object.toString()).not.toContain('98765');
    }, 30_000);

    it('says so when nothing matches', async () => {
        await expect(redact.run([asFile(await makePdf(['hello']))], { ...redact.DEFAULT_REDACT_OPTIONS, terms: ['absent'] }, quiet)).rejects.toThrow(/Nothing to redact/);
    });
});
