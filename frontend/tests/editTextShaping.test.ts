import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import {
    buildShowSegments,
    shapeRun,
    splitScriptRuns,
    type LayoutFont,
    type ShapedGlyph,
} from '@/lib/editTextShaping';
import { fontkit } from '@/lib/fontkit';

let regular: LayoutFont;

beforeAll(async () => {
    const bytes = await fs.readFile(path.join(process.cwd(), 'public', 'fonts', 'NotoSans-Regular.ttf'));
    regular = fontkit.create(new Uint8Array(bytes));
});

describe('splitScriptRuns', () => {
    it('keeps text without Devanagari as one plain run', () => {
        expect(splitScriptRuns('Hello PDF')).toEqual([{ text: 'Hello PDF', complex: false }]);
        expect(splitScriptRuns('Café ₹100 Tiếng Việt, Привет')).toEqual([
            { text: 'Café ₹100 Tiếng Việt, Привет', complex: false },
        ]);
        expect(splitScriptRuns('')).toEqual([{ text: '', complex: false }]);
        expect(splitScriptRuns('  12:30 ')).toEqual([{ text: '  12:30 ', complex: false }]);
    });

    it('marks Devanagari text as one complex run', () => {
        expect(splitScriptRuns('नमस्ते')).toEqual([{ text: 'नमस्ते', complex: true }]);
        expect(splitScriptRuns('मैं हिंदी में लिखना चाहता हूँ।')).toEqual([
            { text: 'मैं हिंदी में लिखना चाहता हूँ।', complex: true },
        ]);
    });

    it('splits a mixed line where the script changes', () => {
        expect(splitScriptRuns('Invoice बिल 123')).toEqual([
            { text: 'Invoice ', complex: false },
            { text: 'बिल 123', complex: true },
        ]);
        expect(splitScriptRuns('नाम: Asha Rao')).toEqual([
            { text: 'नाम: ', complex: true },
            { text: 'Asha Rao', complex: false },
        ]);
        expect(splitScriptRuns('A क B ख')).toEqual([
            { text: 'A ', complex: false },
            { text: 'क ', complex: true },
            { text: 'B ', complex: false },
            { text: 'ख', complex: true },
        ]);
    });

    it('gives leading digits, spaces and symbols to the run that follows', () => {
        expect(splitScriptRuns('123 बिल')).toEqual([{ text: '123 बिल', complex: true }]);
        expect(splitScriptRuns('₹500 दाम')).toEqual([{ text: '₹500 दाम', complex: true }]);
    });

    it('never loses or reorders characters', () => {
        const samples = ['Invoice बिल 123', 'क्ष Á ज़रा 😀 ok', 'x‍क‍y', '।।', 'a\nb'];
        for (const sample of samples)
            expect(splitScriptRuns(sample).map((run) => run.text).join('')).toBe(sample);
    });
});

describe('shapeRun', () => {
    // Expected numbers are the font's own, checked against HarfBuzz for the same font file.
    it('moves the short i matra in front of its consonant', () => {
        const run = shapeRun(regular, 'बिल');
        expect(run.glyphs.map((glyph) => glyph.codePoints)).toEqual([[0x093f], [0x092c], [0x0932]]);
        expect(run.glyphs.map((glyph) => glyph.advance)).toEqual([259, 571, 678]);
        expect(run.advance).toBe(259 + 571 + 678);
        expect(run.unitsPerEm).toBe(1000);
    });

    it('forms conjuncts as one glyph', () => {
        const run = shapeRun(regular, 'क्ष');
        expect(run.glyphs).toHaveLength(1);
        expect(run.glyphs[0].codePoints).toEqual([0x0915, 0x094d, 0x0937]);
        expect(run.glyphs[0].advance).toBe(717);
    });

    it('keeps the mark positions the font asks for', () => {
        const run = shapeRun(regular, 'कू');
        expect(run.glyphs).toEqual([
            { codePoints: [0x0915], advance: 768, defaultAdvance: 768, xOffset: 0, yOffset: 0 },
            { codePoints: [0x0942], advance: 0, defaultAdvance: 0, xOffset: -221, yOffset: 0 },
        ]);
        expect(run.advance).toBe(768);
    });

    it('shapes Devanagari that follows digits in the same run', () => {
        const [run] = splitScriptRuns('12 बिल');
        const shaped = shapeRun(regular, run.text);
        const codePoints = shaped.glyphs.map((glyph) => glyph.codePoints);
        expect(codePoints.slice(-3)).toEqual([[0x093f], [0x092c], [0x0932]]);
    });
});

describe('buildShowSegments', () => {
    const glyph = (extra: Partial<ShapedGlyph> = {}): ShapedGlyph => ({
        codePoints: [0x0915],
        advance: 500,
        defaultAdvance: 500,
        xOffset: 0,
        yOffset: 0,
        ...extra,
    });
    const run = (glyphs: ShapedGlyph[], unitsPerEm = 1000) => ({
        glyphs,
        advance: glyphs.reduce((total, item) => total + item.advance, 0),
        unitsPerEm,
    });

    it('joins glyphs that sit where a viewer puts them anyway', () => {
        expect(buildShowSegments(['0001', '0002', '0003'], run([glyph(), glyph(), glyph()]))).toEqual([
            { rise: 0, items: ['000100020003'] },
        ]);
    });

    it('moves the pen back for a mark and forward again after it', () => {
        // The mark is drawn 221 units left of the pen and does not move it.
        const mark = glyph({ advance: 0, defaultAdvance: 0, xOffset: -221 });
        expect(buildShowSegments(['0001', '0002', '0003'], run([glyph(), mark, glyph()]))).toEqual([
            { rise: 0, items: ['0001', 221, '0002', -221, '0003'] },
        ]);
    });

    it('corrects a glyph whose shaped advance differs from its own width', () => {
        // Shaping narrows the first glyph by 40 units; a viewer would still move by 500.
        const narrowed = glyph({ advance: 460 });
        expect(buildShowSegments(['0001', '0002'], run([narrowed, glyph()]))).toEqual([
            { rise: 0, items: ['0001', 40, '0002'] },
        ]);
    });

    it('starts a new segment when the height changes', () => {
        const raised = glyph({ advance: 0, defaultAdvance: 0, xOffset: -100, yOffset: 150 });
        expect(buildShowSegments(['0001', '0002', '0003'], run([glyph(), raised, glyph()]))).toEqual([
            { rise: 0, items: ['0001'] },
            { rise: 150, items: [100, '0002'] },
            { rise: 0, items: [-100, '0003'] },
        ]);
    });

    it('writes corrections in thousandths of an em, whatever the font units are', () => {
        const mark = glyph({ advance: 0, defaultAdvance: 0, xOffset: -512 });
        expect(buildShowSegments(['0001', '0002'], run([glyph(), mark], 2048))).toEqual([
            { rise: 0, items: ['0001', 250, '0002'] },
        ]);
    });

    it('matches what the font asks for in a real word', () => {
        const shaped = shapeRun(regular, 'कू');
        expect(buildShowSegments(['00AA', '00BB'], shaped)).toEqual([
            { rise: 0, items: ['00AA', 221, '00BB'] },
        ]);
    });
});
