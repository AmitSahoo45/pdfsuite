import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { openPdfjs } from '@/lib/pdfjs';
import * as compress from '@/service/operations/compress';
import * as jpgToPdf from '@/service/operations/jpg-to-pdf';
import * as pdfToJpg from '@/service/operations/pdf-to-jpg';
import * as protect from '@/service/operations/protect';
import * as repair from '@/service/operations/repair';
import * as unlock from '@/service/operations/unlock';

import { asFile, makePdf, noisyPhoto, only, quiet, textOf } from './helpers';

const photoPdf = async (): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const photo = await doc.embedJpg(await noisyPhoto(1600, 1200));
    doc.addPage([400, 300]).drawImage(photo, { x: 0, y: 0, width: 400, height: 300 });
    return doc.save();
};

describe('protect and unlock', () => {
    it('locks with a password and opens again with it', async () => {
        const { outputs } = await protect.run([asFile(await makePdf(['secret']))], { ...protect.DEFAULT_PROTECT_OPTIONS, password: 'pässword' }, quiet);
        await expect(openPdfjs(only(outputs))).rejects.toThrow(/password/i);
        const locked = asFile(only(outputs));
        await expect(unlock.run([locked], { passwords: { 0: 'wrong' } }, quiet)).rejects.toThrow(/incorrect/);
        const opened = await unlock.run([locked], { passwords: { 0: 'pässword' } }, quiet);
        expect(await textOf(only(opened.outputs))).toEqual(['secret']);
    });

    it('sets permissions without an open password', async () => {
        const { outputs } = await protect.run([asFile(await makePdf(['open']))], { ...protect.DEFAULT_PROTECT_OPTIONS, allowPrint: false, allowCopy: false }, quiet);
        const permissions = await (await openPdfjs(only(outputs))).getPermissions();
        expect(permissions).not.toContain(4);
        expect(permissions).not.toContain(16);
        expect(permissions).toContain(8);
    });
});

describe('repair', () => {
    it('rebuilds a file whose end is missing', async () => {
        const doc = await PDFDocument.load(await makePdf(['one', 'two']));
        const whole = await doc.save({ useObjectStreams: false });
        const broken = whole.slice(0, Buffer.from(whole).toString('latin1').lastIndexOf('endobj') + 7);
        const { outputs, details } = await repair.run([asFile(broken)], {}, quiet);
        expect(await textOf(only(outputs))).toEqual(['one', 'two']);
        expect((details as repair.RepairReport[])[0].pages).toBe(2);
    });

    it('finds the pages when the page list is gone too', async () => {
        const whole = await (await PDFDocument.load(await makePdf(['one', 'two', 'three']))).save({ useObjectStreams: false });
        const text = Buffer.from(whole).toString('latin1');
        const broken = text.slice(0, text.indexOf('xref')).replace('/Type /Catalog', '/Type /Catalux').replace('/Type /Pages', '/Type /Pagux');
        const { outputs } = await repair.run([asFile(new Uint8Array(Buffer.from(broken, 'latin1')))], {}, quiet);
        expect(await textOf(only(outputs))).toEqual(['one', 'two', 'three']);
    });

    it('says so when the file is not a PDF', async () => {
        await expect(repair.run([asFile(new TextEncoder().encode('just some text'))], {}, quiet)).rejects.toThrow();
    });
});

describe('compress', () => {
    it('shrinks photos, and more at stronger levels', async () => {
        const source = await photoPdf();
        const sizes: number[] = [];
        for (const level of ['light', 'balanced', 'strong'] as const) {
            const { outputs } = await compress.run([asFile(source)], { level, targetKilobytes: null }, quiet);
            sizes.push(only(outputs).length);
            expect((await openPdfjs(only(outputs))).numPages).toBe(1);
        }
        expect(sizes[0]).toBeLessThan(source.length);
        expect(sizes[1]).toBeLessThan(sizes[0]);
        expect(sizes[2]).toBeLessThan(sizes[1]);
    });

    it('reaches a target size', async () => {
        const { outputs } = await compress.run([asFile(await photoPdf())], { level: 'balanced', targetKilobytes: 40 }, quiet);
        expect(only(outputs).length).toBeLessThanOrEqual(40 * 1024);
    });

    it('needs only a few tries for a target size', async () => {
        const source = await photoPdf();
        const tries = new Set<string>();
        const context = { onProgress: ({ label }: { label: string }) => { if (label.includes(', try ')) tries.add(label); } };
        const sizeAt = async (targetKilobytes: number) => only((await compress.run([asFile(source)], { level: 'balanced', targetKilobytes }, context)).outputs).length;
        const small = await sizeAt(40);
        // A target that nothing reaches gives the smallest file there is.
        expect(await sizeAt(1)).toBeLessThan(small);
        expect(tries.size).toBeLessThanOrEqual(4);
        tries.clear();
        expect(await sizeAt(100_000)).toBe(source.length);
        expect(tries.size).toBe(0);
    });

    it('never returns a larger file', async () => {
        const source = await makePdf(['tiny']);
        const { outputs } = await compress.run([asFile(source)], compress.DEFAULT_COMPRESS_OPTIONS, quiet);
        expect(only(outputs).length).toBeLessThanOrEqual(source.length);
    });

    it('undoes PNG predictors', () => {
        // Two rows of three grey pixels: Sub, then Up.
        expect([...compress.undoPredictor(new Uint8Array([1, 10, 5, 5, 2, 1, 1, 1]), 15, 3, 1)]).toEqual([10, 15, 20, 11, 16, 21]);
    });
});

describe('images', () => {
    it('saves chosen pages as images', async () => {
        const { outputs } = await pdfToJpg.run([asFile(await makePdf(['1', '2', '3']), 'doc.pdf')], { ...pdfToJpg.DEFAULT_PDF_TO_IMAGE_OPTIONS, ranges: '2-3', dpi: 72 }, quiet);
        expect(outputs.map(({ filename }) => filename)).toEqual(['doc-2.jpg', 'doc-3.jpg']);
        expect([...outputs[0].bytes.slice(0, 2)]).toEqual([0xff, 0xd8]);
    });

    it('takes photos out unchanged', async () => {
        const { outputs } = await pdfToJpg.run([asFile(await photoPdf())], { ...pdfToJpg.DEFAULT_PDF_TO_IMAGE_OPTIONS, mode: 'pictures' }, quiet);
        expect(only(outputs)).toEqual(await noisyPhoto(1600, 1200));
    });

    it('needs at least one photo to make a PDF', async () => {
        // Reading image files needs a browser; the end-to-end run covers it. Here only the empty case.
        await expect(jpgToPdf.run([], jpgToPdf.DEFAULT_JPG_TO_PDF_OPTIONS, quiet)).rejects.toThrow();
    });
});
