import { describe, expect, it } from 'vitest';

import { TOOL_LIST } from '@/constants/tools';
import { searchTools } from '@/lib/toolSearch';

const first = (query: string) => searchTools(query)[0]?.id;

describe('searchTools', () => {
    it('returns every tool in home page order for an empty query', () => {
        expect(searchTools('  ')).toEqual(TOOL_LIST);
    });

    it.each([
        ['merge', 'merge'],
        ['pdf to word', 'pdf-to-word'],
        ['word to pdf', 'word-to-pdf'],
        ['make it smaller', 'compress'],
        ['reduce size', 'compress'],
        ['combine', 'merge'],
        ['remove password', 'unlock'],
        ['add password', 'protect'],
        ['black out', 'redact'],
        ['docx', 'pdf-to-word'],
        ['fill form', 'forms'],
        ['signature', 'sign'],
        ['difference', 'compare'],
        ['numbers', 'page-numbers'],
        ['photo', 'jpg-to-pdf'],
        ['webpage', 'html-to-pdf'],
        ['archive', 'pdf-to-pdfa'],
        ['searchable', 'ocr'],
        ['camera', 'scan-to-pdf'],
    ])('finds the right tool first for "%s"', (query, id) => {
        expect(first(query)).toBe(id);
    });

    it('forgives a typo', () => {
        expect(first('comprss')).toBe('compress');
        expect(first('splti')).toBe('split');
        expect(first('watermrk')).toBe('watermark');
    });

    it('lists both directions when only the format is named', () => {
        expect(searchTools('word').slice(0, 2).map((tool) => tool.id).sort()).toEqual(['pdf-to-word', 'word-to-pdf']);
        expect(searchTools('excel').slice(0, 2).map((tool) => tool.id).sort()).toEqual(['excel-to-pdf', 'pdf-to-excel']);
    });

    it('returns nothing for words no tool covers', () => {
        expect(searchTools('zzzzqqq')).toEqual([]);
    });
});
