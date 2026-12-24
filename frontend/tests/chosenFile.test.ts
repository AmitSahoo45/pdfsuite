import { describe, expect, it } from 'vitest';

import { readChosen } from '@/lib/chosenFile';
import { openPdfjs } from '@/lib/pdfjs';
import { loadOperation } from '@/service/operations';
import { DEFAULT_COMPRESS_OPTIONS, DEFAULT_JPG_TO_PDF_OPTIONS, DEFAULT_MERGE_OPTIONS, DEFAULT_SCAN_OPTIONS, DEFAULT_SPLIT_OPTIONS } from '@/service/operations/options';
import type { JobId, OperationFile } from '@/types/operation';

import { asFile, makePdf, quiet, textOf } from './operations/helpers';

/** What Chrome says about a file that was saved again after it was added, and about one that was deleted. */
const WORDS = {
    NotReadableError: 'The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.',
    NotFoundError: 'A requested file or directory could not be found at the time an operation was processed.',
};

const failing = (error: Error, name: string, type: string): OperationFile =>
    ({ name, blob: Object.assign(new File(['x'], name, { type }), { arrayBuffer: () => Promise.reject(error) }) });

const HELP = /changed, moved or deleted after you added it\. Remove it here and add it again/;

describe('a file that is gone', () => {
    it.each(Object.entries(WORDS))('explains a %s in plain words', async (name, message) => {
        const { blob } = failing(new DOMException(message, name), 'plan.pdf', 'application/pdf');
        await expect(readChosen(blob)).rejects.toThrow(HELP);
        await expect(openPdfjs(blob)).rejects.toThrow(HELP);
    });

    it('keeps the words of any other error', async () => {
        await expect(readChosen(failing(new RangeError('Array buffer allocation failed'), 'big.pdf', 'application/pdf').blob)).rejects.toThrow(RangeError);
    });

    it.each<[JobId, string, unknown]>([
        ['merge', 'plan.pdf', DEFAULT_MERGE_OPTIONS],
        ['split', 'plan.pdf', { ...DEFAULT_SPLIT_OPTIONS, mode: 'every' }],
        ['compress', 'plan.pdf', DEFAULT_COMPRESS_OPTIONS],
        ['jpg-to-pdf', 'photo.jpg', DEFAULT_JPG_TO_PDF_OPTIONS],
        ['scan-to-pdf', 'photo.jpg', DEFAULT_SCAN_OPTIONS],
    ])('says what to do in %s', async (id, name, options) => {
        const run = await loadOperation(id);
        await expect(run([failing(new DOMException(WORDS.NotFoundError, 'NotFoundError'), name, name.endsWith('pdf') ? 'application/pdf' : 'image/jpeg')], options, quiet)).rejects.toThrow(HELP);
    });

    it('does not lose the other files', async () => {
        const run = await loadOperation('merge');
        const { outputs, warnings } = await run([asFile(await makePdf(['First']), 'first.pdf'), failing(new DOMException(WORDS.NotReadableError, 'NotReadableError'), 'plan.pdf', 'application/pdf'), asFile(await makePdf(['Last']), 'last.pdf')], DEFAULT_MERGE_OPTIONS, quiet);
        expect(await textOf(outputs[0].bytes)).toEqual(['First', 'Last']);
        expect(warnings).toEqual([expect.stringMatching(/^plan\.pdf: This file was changed/)]);
    });
});
