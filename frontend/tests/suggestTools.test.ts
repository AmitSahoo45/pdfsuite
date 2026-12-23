import { describe, expect, it } from 'vitest';

import { kindOf, suggestTools, type FileFacts } from '@/lib/suggestTools';

const pdf = (facts: Partial<FileFacts> = {}): FileFacts => ({ kind: 'pdf', size: 50_000, state: 'fine', pages: 3, hasText: true, fields: 0, language: null, ...facts });
const ids = (...files: FileFacts[]) => suggestTools(files).map(({ id }) => id);

describe('suggestTools', () => {
    it('starts with what the file needs most', () => {
        expect(ids(pdf({ state: 'locked' }))).toEqual(['unlock']);
        expect(ids(pdf({ state: 'broken' }))).toEqual(['repair']);
        expect(ids(pdf({ hasText: false }))[0]).toBe('ocr');
        expect(ids(pdf({ fields: 4 }))[0]).toBe('forms');
        expect(ids(pdf({ size: 30 * 1_048_576 }))[0]).toBe('compress');
        expect(ids(pdf({ language: 'Hindi' }))[0]).toBe('translate');
    });

    it('offers no page tools for a single page', () => {
        expect(ids(pdf({ pages: 1 }))).not.toContain('split');
    });

    it('offers to join several files, and to compare two', () => {
        expect(ids(pdf(), pdf()).slice(0, 2)).toEqual(['merge', 'compare']);
        expect(ids(pdf(), pdf(), pdf())).not.toContain('compare');
        expect(ids(pdf({ state: 'locked' }), pdf({ state: 'limited' }))[0]).toBe('unlock');
    });

    it('offers tools for each kind in a mixed pile', () => {
        expect(ids(pdf({ kind: 'image' }), pdf({ kind: 'word' }))).toEqual(['jpg-to-pdf', 'scan-to-pdf', 'word-to-pdf']);
        expect(ids(pdf({ kind: 'other' }))).toEqual([]);
    });
});

describe('kindOf', () => {
    it.each([['a.PDF', '', 'pdf'], ['a.docx', '', 'word'], ['a.csv', 'text/csv', 'excel'], ['photo', 'image/png', 'image'], ['a.zip', 'application/zip', 'other'], ['a.htm', '', 'html']])('%s %s is %s', (name, type, kind) => {
        expect(kindOf({ name, type })).toBe(kind);
    });
});
