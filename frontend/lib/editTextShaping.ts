import type { fontkit } from '@/lib/fontkit';

// pdf-lib draws a string as one row of glyphs: it shapes the whole string with the script of its
// first letter and ignores the positions the font asks for. That is fine for Latin text and wrong
// for Hindi, so Devanagari runs are split out, shaped on their own, and drawn glyph by glyph.

export type LayoutFont = ReturnType<typeof fontkit.create>;

export interface ScriptRun {
    text: string;
    /** True for Devanagari: needs its own shaping pass and positioned glyphs. */
    complex: boolean;
}

export interface ShapedGlyph {
    /** The characters this glyph stands for (several for a conjunct). */
    codePoints: number[];
    /** How far the pen moves after this glyph, in font units. */
    advance: number;
    /** The glyph's own width in the font. A PDF viewer moves the pen by this much on its own. */
    defaultAdvance: number;
    /** Where the glyph is drawn relative to the pen, in font units. */
    xOffset: number;
    yOffset: number;
}

export interface ShapedRun {
    glyphs: ShapedGlyph[];
    /** Width of the whole run in font units. */
    advance: number;
    unitsPerEm: number;
}

/** One group of glyphs drawn at the same height. */
export interface ShowSegment {
    /** Distance above the baseline, in font units. */
    rise: number;
    /** Glyph codes (hex) to show, and pen corrections between them in 1/1000 em (positive = left). */
    items: Array<string | number>;
}

const DEVANAGARI_RANGES: ReadonlyArray<readonly [number, number]> = [
    [0x0900, 0x097f], // Devanagari
    [0x1cd0, 0x1cff], // Vedic Extensions
    [0xa8e0, 0xa8ff], // Devanagari Extended
];

// Built from a string: the tsconfig target predates Unicode property escapes in regex literals.
const LETTER = new RegExp('\\p{L}', 'u');

const isDevanagari = (codePoint: number): boolean =>
    DEVANAGARI_RANGES.some(([first, last]) => codePoint >= first && codePoint <= last);

/**
 * Splits a line where it changes between Devanagari and other letters. Spaces, digits,
 * punctuation and marks have no script of their own: they stay with the run before them, or with
 * the first run when the line starts with them. A line without Devanagari is one plain run.
 */
export const splitScriptRuns = (line: string): ScriptRun[] => {
    const runs: ScriptRun[] = [];
    let leading = '';

    for (const char of line) {
        const complex = isDevanagari(char.codePointAt(0) ?? 0)
            ? true
            : LETTER.test(char) ? false : null;
        const current = runs[runs.length - 1];

        if (complex === null) {
            if (current)
                current.text += char;
            else
                leading += char;
        } else if (current && current.complex === complex) {
            current.text += char;
        } else {
            runs.push({ text: leading + char, complex });
            leading = '';
        }
    }

    return runs.length > 0 ? runs : [{ text: line, complex: false }];
};

/** Shapes one run with the font's own rules: reordering, conjuncts and mark positions. */
export const shapeRun = (font: LayoutFont, text: string): ShapedRun => {
    const { glyphs, positions } = font.layout(text);
    let advance = 0;

    const shaped = glyphs.map((glyph, index): ShapedGlyph => {
        const position = positions[index];
        advance += position.xAdvance;
        return {
            codePoints: [...glyph.codePoints],
            advance: position.xAdvance,
            defaultAdvance: glyph.advanceWidth,
            xOffset: position.xOffset,
            yOffset: position.yOffset,
        };
    });

    return { glyphs: shaped, advance, unitsPerEm: font.unitsPerEm };
};

const roundCorrection = (value: number): number => {
    const rounded = Math.round(value * 1000) / 1000;
    return rounded === 0 ? 0 : rounded;
};

/**
 * Turns a shaped run into what a PDF text operator needs. `codes[i]` is the font's code for
 * `run.glyphs[i]`. After each glyph a PDF viewer moves the pen by the glyph's own width; the
 * corrections put it where the shaping wants the next glyph to start.
 */
export const buildShowSegments = (codes: string[], run: ShapedRun): ShowSegment[] => {
    const toThousandths = 1000 / run.unitsPerEm;
    const segments: ShowSegment[] = [];
    // How far the viewer's pen is to the right of the shaped pen position, in font units.
    let overshoot = 0;

    run.glyphs.forEach((glyph, index) => {
        let segment = segments[segments.length - 1];
        if (!segment || segment.rise !== glyph.yOffset) {
            segment = { rise: glyph.yOffset, items: [] };
            segments.push(segment);
        }

        const correction = roundCorrection((overshoot - glyph.xOffset) * toThousandths);
        const last = segment.items[segment.items.length - 1];
        if (correction !== 0)
            segment.items.push(correction, codes[index]);
        else if (typeof last === 'string')
            segment.items[segment.items.length - 1] = last + codes[index];
        else
            segment.items.push(codes[index]);

        overshoot = glyph.xOffset + glyph.defaultAdvance - glyph.advance;
    });

    return segments;
};
