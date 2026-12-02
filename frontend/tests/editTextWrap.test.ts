import { describe, expect, it } from 'vitest';

import { wrapTextLines } from '@/lib/editTextWrap';

const measure = (value: string): number => value.length;

describe('editTextWrap', () => {
    it('wraps words that exceed the max width', () => {
        expect(wrapTextLines('hello world friends', measure, 8)).toEqual([
            'hello',
            'world',
            'friends',
        ]);
    });

    it('keeps explicit blank lines', () => {
        expect(wrapTextLines('one\n\ntwo', measure, 20)).toEqual(['one', '', 'two']);
    });

    it('breaks oversized tokens', () => {
        expect(wrapTextLines('abcdefghij', measure, 4)).toEqual(['abcd', 'efgh', 'ij']);
    });
});
