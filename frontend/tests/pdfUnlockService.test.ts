import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFArray, PDFRawStream, decodePDFRawStream, type PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { loadUnprotectedPdf, readTrailerEncryption } from '@/lib/pdfEncryption';
import { isUnlockPdfError, unlockPdfBytes, unlockedFilename } from '@/service/pdfUnlockService';

// Every fixture is the same 2-page statement as plain.pdf, saved by qpdf (via pikepdf).
// "user-*-password" files open with PASSWORD (owner password: OWNER_PASSWORD).
const PASSWORD = 'open sesame';
const OWNER_PASSWORD = 'owner-secret';

const OWNER_ONLY = [
    'owner-rc4-classic-trailer.pdf',
    'owner-aes256-object-streams.pdf',
    'owner-aes256-linearized-xref-stream.pdf',
    'owner-aes256-linearized-object-streams.pdf',
];
const USER_PASSWORD = [
    'user-rc4-password.pdf',
    'user-aes128-password.pdf',
    'user-aes256-password.pdf',
    'user-aes256-linearized-password.pdf',
];

const fixture = async (name: string): Promise<Uint8Array> =>
    new Uint8Array(await fs.readFile(path.join(process.cwd(), 'tests', 'fixtures', 'protected-pdf', name)));

/** Decoded page content of every page, as text, so decrypted output can be compared with plain.pdf. */
const pageContents = (doc: PDFDocument): string[] => doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray
        ? contents.asArray().map((ref) => doc.context.lookup(ref))
        : [contents];
    return streams.map((stream) => {
        if (!(stream instanceof PDFRawStream))
            throw new Error('Unexpected content stream type');
        return new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
    }).join('\n');
});

const expectSameAsPlain = async (output: Uint8Array) => {
    expect(readTrailerEncryption(output)).toBe(false);
    const unlocked = await loadUnprotectedPdf(output);
    const plain = await loadUnprotectedPdf(await fixture('plain.pdf'));
    expect(unlocked.getPageCount()).toBe(2);
    expect(pageContents(unlocked)).toEqual(pageContents(plain));
};

const unlockError = async (promise: Promise<unknown>) => {
    const error = await promise.then(() => null, (reason: unknown) => reason);
    expect(isUnlockPdfError(error)).toBe(true);
    return error as { code: string };
};

describe('unlockPdfBytes', () => {
    it.each(OWNER_ONLY)('removes editing restrictions from %s without a password', async (name) => {
        await expectSameAsPlain(await unlockPdfBytes(await fixture(name)));
    });

    it.each(USER_PASSWORD)('decrypts %s with the open password', async (name) => {
        await expectSameAsPlain(await unlockPdfBytes(await fixture(name), { password: PASSWORD }));
    });

    it.each(USER_PASSWORD)('decrypts %s with the owner password', async (name) => {
        await expectSameAsPlain(await unlockPdfBytes(await fixture(name), { password: OWNER_PASSWORD }));
    });

    it.each(USER_PASSWORD)('asks for the password of %s when none is given', async (name) => {
        expect((await unlockError(unlockPdfBytes(await fixture(name)))).code).toBe('password-required');
    });

    it.each(USER_PASSWORD)('rejects a wrong password for %s', async (name) => {
        expect((await unlockError(unlockPdfBytes(await fixture(name), { password: 'nope' }))).code)
            .toBe('password-incorrect');
    });

    it('reports a PDF that is not protected', async () => {
        expect((await unlockError(unlockPdfBytes(await fixture('plain.pdf')))).code).toBe('not-protected');
    });

    it('stops when cancelled', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(unlockPdfBytes(await fixture(OWNER_ONLY[0]), { signal: controller.signal }))
            .rejects.toMatchObject({ name: 'AbortError' });
    });
});

describe('unlockedFilename', () => {
    it('adds a suffix before the extension', () => {
        expect(unlockedFilename('Statement.PDF')).toBe('Statement_unlocked.pdf');
        expect(unlockedFilename('report')).toBe('report_unlocked.pdf');
    });
});
