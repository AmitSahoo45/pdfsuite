import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import {
    ProtectedPdfError,
    isProtectedPdfError,
    loadUnprotectedPdf,
    protectedPdfMessage,
    readTrailerEncryption,
} from '@/lib/pdfEncryption';
import { flattenEditedPdf } from '@/service/pdfEditService';
import { mergePdfFiles } from '@/service/pdfMergeService';
import { splitPdfFiles } from '@/service/pdfSplitService';
import type { OverlayObject, PageLayout } from '@/types/editOverlay';

// Fixtures are one 2-page statement saved by qpdf (via pikepdf) with different protection and
// file layouts. "owner" files open without a password; the "user" file needs one to open.
const PLAIN = [
    'plain.pdf',
    'plain-linearized-xref-stream.pdf',
    // An unencrypted file whose page text literally contains "trailer << /Encrypt 9 0 R >>".
    'plain-encrypt-text-in-content.pdf',
];
const PROTECTED = [
    'owner-rc4-classic-trailer.pdf',
    'owner-aes256-object-streams.pdf',
    // pdf-lib forgets /Encrypt for these two: a later cross-reference stream overwrites it.
    'owner-aes256-linearized-xref-stream.pdf',
    'owner-aes256-linearized-object-streams.pdf',
    'user-aes256.pdf',
];

const fixture = async (name: string): Promise<Uint8Array> =>
    new Uint8Array(await fs.readFile(path.join(process.cwd(), 'tests', 'fixtures', 'protected-pdf', name)));

const asFile = (bytes: Uint8Array): File => ({
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
} as unknown as File);

const withJunkPrefix = (bytes: Uint8Array): Uint8Array => {
    const junk = new TextEncoder().encode('﻿junk\r\n');
    const out = new Uint8Array(junk.length + bytes.length);
    out.set(junk);
    out.set(bytes, junk.length);
    return out;
};

const letterLayout = (pageIndex: number): PageLayout => ({
    pageIndex,
    width: 612,
    height: 792,
    rotation: 0,
    viewBox: [0, 0, 612, 792],
    userUnit: 1,
});

const rectOverlay: OverlayObject = {
    id: 'rect-1',
    kind: 'rect',
    pageIndex: 0,
    x: 72,
    y: 300,
    width: 200,
    height: 50,
    rotation: 0,
    opacity: 1,
    stroke: '#0000ff',
    fill: '#0000ff',
    strokeWidth: 2,
};

describe('readTrailerEncryption', () => {
    it.each(PROTECTED)('reports %s as encrypted', async (name) => {
        expect(readTrailerEncryption(await fixture(name))).toBe(true);
    });

    it.each(PLAIN)('reports %s as not encrypted', async (name) => {
        expect(readTrailerEncryption(await fixture(name))).toBe(false);
    });

    it('still finds the trailer when junk precedes the %PDF header', async () => {
        expect(readTrailerEncryption(withJunkPrefix(await fixture('owner-aes256-linearized-xref-stream.pdf')))).toBe(true);
        expect(readTrailerEncryption(withJunkPrefix(await fixture('owner-rc4-classic-trailer.pdf')))).toBe(true);
        expect(readTrailerEncryption(withJunkPrefix(await fixture('plain-linearized-xref-stream.pdf')))).toBe(false);
        expect(readTrailerEncryption(withJunkPrefix(await fixture('plain.pdf')))).toBe(false);
    });

    it('reports PDFs written by pdf-lib as not encrypted', async () => {
        const doc = await PDFDocument.create();
        doc.addPage([300, 400]);
        expect(readTrailerEncryption(await doc.save())).toBe(false);
        expect(readTrailerEncryption(await doc.save({ useObjectStreams: false }))).toBe(false);
    });

    it('returns null instead of guessing when the cross-reference data cannot be read', async () => {
        const bytes = await fixture('owner-rc4-classic-trailer.pdf');
        expect(readTrailerEncryption(bytes.subarray(0, bytes.length - 40))).toBeNull();
        expect(readTrailerEncryption(new Uint8Array(0))).toBeNull();
        expect(readTrailerEncryption(new TextEncoder().encode('not a pdf startxref 999999 %%EOF'))).toBeNull();
        expect(readTrailerEncryption(new TextEncoder().encode('%PDF-1.7\nstartxref\n0\n%%EOF'))).toBeNull();
    });
});

describe('loadUnprotectedPdf', () => {
    it.each(PROTECTED)('refuses %s', async (name) => {
        const error = await loadUnprotectedPdf(await fixture(name)).then(() => null, (reason: unknown) => reason);
        expect(error).toBeInstanceOf(ProtectedPdfError);
        expect(isProtectedPdfError(error)).toBe(true);
        expect((error as Error).message).toBe(protectedPdfMessage());
    });

    it.each(PLAIN)('loads %s', async (name) => {
        const doc = await loadUnprotectedPdf(await fixture(name));
        expect(doc.getPageCount()).toBe(2);
    });

    it('accepts an ArrayBuffer', async () => {
        const bytes = await fixture('plain.pdf');
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        expect((await loadUnprotectedPdf(buffer)).getPageCount()).toBe(2);
        await expect(loadUnprotectedPdf((await fixture('user-aes256.pdf')).buffer as ArrayBuffer))
            .rejects.toBeInstanceOf(ProtectedPdfError);
    });

    it('falls back to what pdf-lib parsed when the cross-reference data is unreadable', async () => {
        const bytes = await fixture('owner-rc4-classic-trailer.pdf');
        // Cut off "startxref <offset> %%EOF" but keep the trailer dictionary.
        const text = new TextDecoder('latin1').decode(bytes);
        const truncated = bytes.subarray(0, text.lastIndexOf('startxref'));
        expect(readTrailerEncryption(truncated)).toBeNull();
        await expect(loadUnprotectedPdf(truncated)).rejects.toBeInstanceOf(ProtectedPdfError);
    });

    it('names the file in the message when asked to', () => {
        expect(protectedPdfMessage('statement.pdf')).toMatch(/^statement\.pdf is protected/);
        expect(protectedPdfMessage()).toMatch(/^This PDF is protected/);
    });

    it('recognises protected errors only', () => {
        expect(isProtectedPdfError(new ProtectedPdfError())).toBe(true);
        expect(isProtectedPdfError(new Error('This PDF is protected'))).toBe(false);
        expect(isProtectedPdfError(null)).toBe(false);
    });
});

describe('protected PDFs in the browser-only tools', () => {
    it.each(PROTECTED)('Edit PDF refuses to flatten %s instead of writing a broken file', async (name) => {
        await expect(flattenEditedPdf({
            sourceBytes: await fixture(name),
            overlays: [rectOverlay],
            images: {},
            pageLayouts: [letterLayout(0), letterLayout(1)],
            originalFilename: name,
        })).rejects.toThrow(protectedPdfMessage());
    });

    it.each(PLAIN)('Edit PDF still flattens %s', async (name) => {
        const result = await flattenEditedPdf({
            sourceBytes: await fixture(name),
            overlays: [rectOverlay],
            images: {},
            pageLayouts: [letterLayout(0), letterLayout(1)],
            originalFilename: name,
        });
        expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(2);
    });

    it.each(PROTECTED)('Merge PDF skips %s with a warning instead of adding blank pages', async (name) => {
        const result = await mergePdfFiles({
            files: [
                { name: 'plain.pdf', file: asFile(await fixture('plain.pdf')), rotation: 0 },
                { name, file: asFile(await fixture(name)), rotation: 0 },
            ],
        });
        expect(result.warnings).toEqual([{ fileName: name, message: protectedPdfMessage() }]);
        expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(2);
    });

    it.each(PROTECTED)('Split PDF skips %s with a warning instead of writing blank pages', async (name) => {
        const result = await splitPdfFiles({
            files: [
                { name: 'plain.pdf', file: asFile(await fixture('plain.pdf')), rotation: 0 },
                { name, file: asFile(await fixture(name)), rotation: 0 },
            ],
            mode: 'extract-all',
            rangeInput: '1-2',
            selectedPagesInput: '1',
            fixedChunkSize: 2,
            mergeOutputs: false,
        });
        expect(result.warnings).toEqual([{ fileName: name, message: protectedPdfMessage() }]);
        expect(result.outputs.map((output) => output.filename)).toEqual([
            '1_plain_page_1.pdf',
            '1_plain_page_2.pdf',
        ]);
    });
});
