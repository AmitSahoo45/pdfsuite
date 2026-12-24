import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';

import { readFacts } from '@/lib/readFacts';

describe('readFacts', () => {
    it('counts the pages of a PDF', async () => {
        const doc = await PDFDocument.create();
        doc.addPage();
        doc.addPage();
        expect(await readFacts(new File([await doc.save() as BlobPart], 'a.pdf'))).toMatchObject({ kind: 'pdf', state: 'fine', pages: 2, hasText: false });
    });

    it('tells a damaged PDF from a file that only has the name of one', async () => {
        expect(await readFacts(new File(['%PDF-1.7 and then nothing'], 'cut.pdf'))).toMatchObject({ kind: 'pdf', state: 'broken' });
        expect((await readFacts(new File(['Notes, not a PDF'], 'notes.pdf'))).kind).toBe('other');
        expect((await readFacts(new File([], 'empty.pdf'))).kind).toBe('other');
    });
});
