import { describe, expect, it } from 'vitest';

import { looksLikePdf } from '@/lib/looksLikePdf';

const filler = 'x'.repeat(100_000);

describe('looksLikePdf', () => {
    it.each([
        ['a whole file', '%PDF-1.7\n1 0 obj\n<< >>\nendobj\n%%EOF'],
        ['one whose first bytes are gone', `gone\n12 0 obj<< /Type /Page >>${filler}`],
        ['one with only its end', `${filler}startxref\n9\n%%EOF\n`],
        ['one that begins late', `mail header\n%PDF-1.4${filler}`],
    ])('takes %s', async (_, text) => {
        expect(await looksLikePdf(new Blob([text]))).toBe(true);
    });

    it.each([
        ['an empty file', ''],
        ['a text', 'Notes about the object of the 2 objections.'],
        ['a web page', `<!doctype html><p>${filler}</p>`],
    ])('refuses %s', async (_, text) => {
        expect(await looksLikePdf(new Blob([text]))).toBe(false);
    });

    it('does not read the middle of a long file', async () => {
        expect(await looksLikePdf(new Blob([filler, '%PDF-1.7', filler]))).toBe(false);
    });
});
