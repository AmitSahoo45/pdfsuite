import { loadPdfjs, type PdfjsPage } from './pdfjs';

type TextContent = Awaited<ReturnType<PdfjsPage['getTextContent']>>;
type Viewport = ReturnType<PdfjsPage['getViewport']>;
type Matrix = number[];

/** An area on the displayed page, in units of the viewport. */
export interface Area {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

/** The room to give a letter, in type sizes: on its sides, below the writing line and above it. */
export interface Room {
    side: number;
    below: number;
    above: number;
}

/** A letter the way the page draws it. */
export interface Glyph {
    /** A space for all white space. A joined letter such as "fi" has more than one. */
    text: string;
    /** Puts a square of one type size, with its corner on the writing line, on the page. */
    matrix: Matrix;
    /** How far the pen moves, in type sizes: to the right, or down in vertical text. */
    advance: number;
    vertical: boolean;
    /** Lowest and highest point of a font that is made of drawings. */
    reach: [number, number];
    /** pdf.js leaves text out that starts beside the page. */
    onPage: boolean;
    invisible: boolean;
    /** The form field or comment it is part of. */
    note: string | null;
}

interface Font {
    fontMatrix?: Matrix;
    vertical?: boolean;
    defaultVMetrics?: number[];
    isType3Font?: boolean;
    bbox?: number[];
}

const START: Matrix = [1, 0, 0, 1, 0, 0];
const FRESH = { page: START, line: START, text: START, font: {} as Font, size: 0, spacing: 0, wordSpacing: 0, stretch: 1, leading: 0, rise: 0, invisible: false, mask: false, note: null as string | null };

/** White space, marks without a width, and marks that are never shown: the groups pdf.js uses. */
const SPECIAL = /^(\s)|(\p{Mn})|(\p{Cf})$/u;

/** Follows the drawing commands of a page and tells where every letter ends up, with the widths of the fonts. */
export const readGlyphs = async (page: PdfjsPage): Promise<Glyph[]> => {
    const { OPS, Util, normalizeUnicode } = await loadPdfjs();
    const { fnArray, argsArray } = await page.getOperatorList({ intent: 'any' });
    const [left, bottom, right, top] = page.view;
    const glyphs: Glyph[] = [];
    const stack: typeof FRESH[] = [];
    let pen = { ...FRESH };
    const enter = (matrix?: Matrix | null) => {
        stack.push(pen);
        pen = { ...pen, page: matrix ? Util.transform(pen.page, matrix) : pen.page };
    };
    const newLine = (x: number, y: number) => { pen.line = pen.text = Util.transform(pen.line, [1, 0, 0, 1, x, y]); };
    const move = (x: number, y: number) => { pen.text = Util.transform(pen.text, [1, 0, 0, 1, x, y]); };
    const setFont = async (name: string, size: number) => {
        pen.font = await new Promise<Font>((resolve) => page.commonObjs.get(name, resolve));
        pen.size = size;
    };

    for (let index = 0; index < fnArray.length; index += 1) {
        const args = argsArray[index];
        switch (fnArray[index]) {
            case OPS.save: enter(); break;
            case OPS.paintFormXObjectBegin: enter(args[0]); break;
            // Its matrix comes once more, with the drawing that always follows.
            case OPS.beginGroup: enter(); pen.mask ||= Boolean(args[0].smask); break;
            case OPS.beginAnnotation: enter(); pen = { ...FRESH, page: Util.transform(args[2], args[3]), note: args[0] }; break;
            case OPS.restore:
            case OPS.paintFormXObjectEnd:
            case OPS.endGroup:
            case OPS.endAnnotation: pen = stack.pop() ?? pen; break;
            case OPS.transform: pen.page = Util.transform(pen.page, args); break;
            case OPS.setGState: for (const [key, value] of args[0]) if (key === 'Font') await setFont(value[0], value[1]); break;
            case OPS.setFont: await setFont(args[0], args[1]); break;
            case OPS.setCharSpacing: pen.spacing = args[0]; break;
            case OPS.setWordSpacing: pen.wordSpacing = args[0]; break;
            case OPS.setHScale: pen.stretch = args[0] / 100; break;
            case OPS.setLeading: pen.leading = args[0]; break;
            case OPS.setTextRise: pen.rise = args[0]; break;
            case OPS.setTextRenderingMode: pen.invisible = args[0] % 4 === 3; break;
            case OPS.beginText: pen.line = pen.text = START; break;
            case OPS.setTextMatrix: pen.line = pen.text = Array.from(args[0] as Float32Array); break;
            case OPS.moveText: newLine(args[0], args[1]); break;
            case OPS.setLeadingMoveText: pen.leading = -args[1]; newLine(args[0], args[1]); break;
            case OPS.nextLine: newLine(0, -pen.leading); break;
            case OPS.showText: {
                if (pen.mask) break;
                const { font, size, stretch } = pen;
                const vertical = Boolean(font.vertical);
                const unit = font.fontMatrix?.[0] ?? 0.001;
                const height = font.isType3Font && font.fontMatrix ? font.fontMatrix[3] : 0;
                // The letters of some of these fonts are drawn upside down and turned by the matrix.
                const [low, high] = [(font.bbox?.[1] ?? 0) * height, (font.bbox?.[3] ?? 0) * height].sort((a, b) => a - b);
                for (const glyph of args[0]) {
                    if (typeof glyph === 'number') {
                        const back = (glyph * size) / -1000;
                        move(vertical ? 0 : back * stretch, vertical ? back : 0);
                        continue;
                    }
                    const metric = vertical ? glyph.vmetric ?? font.defaultVMetrics : null;
                    const advance = (metric ? -metric[0] : glyph.width) * unit;
                    const matrix = Util.transform(Util.transform(pen.page, pen.text), [size * stretch, 0, 0, size, 0, pen.rise]);
                    const [, space, accent, mark] = SPECIAL.exec(glyph.unicode) ?? [];
                    const [x, y, length] = [matrix[4], matrix[5], advance * size];
                    glyphs.push({
                        text: space ? ' ' : mark ? '' : normalizeUnicode(glyph.unicode).replace(/\s/g, ''),
                        matrix, advance, vertical, invisible: pen.invisible, note: pen.note,
                        reach: [low, high],
                        onPage: Boolean(accent) || (vertical
                            ? x >= left && x <= right && y - length >= bottom && y <= top
                            : x + length >= left && x <= right && y >= bottom && y <= top),
                    });
                    const gap = pen.spacing + (glyph.isSpace ? pen.wordSpacing : 0);
                    move(vertical ? 0 : (length + gap) * stretch, vertical ? gap - length : 0);
                }
                break;
            }
            default:
        }
    }
    return glyphs;
};

export const join = (areas: Area[]): Area => ({
    left: Math.min(...areas.map(({ left }) => left)), right: Math.max(...areas.map(({ right }) => right)),
    top: Math.min(...areas.map(({ top }) => top)), bottom: Math.max(...areas.map(({ bottom }) => bottom)),
});

const areaOf = (viewport: Viewport, [a, b, c, d, e, f]: Matrix, [left, below, right, above]: number[]): Area =>
    join([[left, below], [right, below], [left, above], [right, above]].map(([x, y]) => {
        const [across, down] = viewport.convertToViewportPoint((a * x) + (c * y) + e, (b * x) + (d * y) + f);
        return { left: across, right: across, top: down, bottom: down };
    }));

const squareOf = (length: number, vertical: boolean, { side, below, above }: Room, [low, high]: number[] = [0, 0]) =>
    (vertical ? [-0.5 - side, -length - side, 0.5 + side, side] : [-side, Math.min(-below, low), length + side, Math.max(above, high)]);

const LEFT_TO_RIGHT = /[A-Za-z\d\u00c0-\u024f\u0660-\u0669]+(?:[.,:/@-][A-Za-z\d\u00c0-\u024f\u0660-\u0669]+)*/g;
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]+/g;

/** pdf.js gives Hebrew and Arabic in reading order. Tells which drawn letter comes first, second and so on. */
const readingOrder = (drawn: string, dir: string): number[] => {
    const order = Array.from({ length: drawn.length }, (_, index) => index);
    for (const run of drawn.matchAll(dir === 'rtl' ? LEFT_TO_RIGHT : RIGHT_TO_LEFT))
        order.splice(run.index, run[0].length, ...order.slice(run.index, run.index + run[0].length).reverse());
    return dir === 'rtl' ? order.reverse() : order;
};

/** Hebrew and Arabic the way a page holds it, from left to right. Readers turn it back. */
export const asDrawn = (text: string): string => (text.search(RIGHT_TO_LEFT) < 0 ? text : readingOrder(text, 'rtl').map((index) => text[index]).join(''));

export interface PlacedText {
    /** The area of each letter of the piece, null for spaces. */
    letters: (Area | null)[];
    /** False when the letters could not be told apart: each one then has the area of the whole piece. */
    exact: boolean;
}

/**
 * Places the letters of each piece of text. pdf.js only tells where a piece starts and ends, and letters differ in
 * width, so each one is looked up in what the page draws.
 */
export const placeText = ({ items }: TextContent, glyphs: Glyph[], viewport: Viewport, room: Room): PlacedText[] => {
    const drawn = glyphs.filter(({ text, onPage, note }) => text.trim() && onPage && note === null);
    let next = 0;
    return items.map((item) => {
        if (!('str' in item) || !item.str.trim()) return { letters: [], exact: true };
        const { str, dir, transform } = item;
        const wanted = str.replace(/\s/g, '');
        const vertical = dir === 'ttb';
        const size = Math.hypot(transform[2], transform[3]);
        /** Whether a letter stands where pdf.js puts this piece. If not, its place is not known after all. */
        const isHere = ({ matrix }: Glyph): boolean => {
            const [x, y] = [matrix[4] - transform[4], matrix[5] - transform[5]];
            const width = Math.hypot(transform[0], transform[1]) || 1;
            const [along, across] = [((x * transform[0]) + (y * transform[1])) / width, ((y * transform[0]) - (x * transform[1])) / width];
            const least = Math.max(0.5, size * 0.1);
            // A piece can start with a space, which is not among the letters.
            return vertical ? Math.abs(along) < size : Math.abs(across) < least && along > -least && along < (str[0].trim() ? least : item.width);
        };
        const read = (from: number): Glyph[] | null => {
            if (!drawn[from] || !isHere(drawn[from])) return null;
            const owners: Glyph[] = [];
            let text = '';
            let at = from;
            for (; at < drawn.length && text.length < wanted.length; at += 1) {
                text += drawn[at].text;
                while (owners.length < text.length) owners.push(drawn[at]);
            }
            const order = readingOrder(text, dir);
            if (order.map((index) => text[index]).join('') !== wanted) return null;
            next = at;
            return order.map((index) => owners[index]);
        };
        let owners = read(next);
        // After a piece that did not fit, the place tells where to go on.
        for (let at = next + 1; !owners && at < drawn.length; at += 1) owners = read(at);

        const length = vertical ? item.height / (size || 1) : item.width / (Math.hypot(transform[0], transform[1]) || 1);
        const whole = areaOf(viewport, transform, squareOf(length, vertical, room));
        let at = 0;
        const letters = Array.from({ length: str.length }, (_, index) => {
            if (!str[index].trim()) return null;
            const owner = owners?.[at++];
            return owner ? areaOf(viewport, owner.matrix, squareOf(owner.advance, owner.vertical, room, owner.reach)) : whole;
        });
        // Invisible text lies over a scan. It fits the words in the picture, not their letters.
        if (owners?.some(({ invisible }) => invisible))
            for (const { index, 0: word } of str.matchAll(/\S+/g)) letters.fill(join(letters.slice(index, index + word.length) as Area[]), index, index + word.length);
        return { letters, exact: owners !== null };
    });
};

/** What a form field, stamp or signature shows, by the name pdf.js gives it. */
export const drawnInNotes = (glyphs: Glyph[]): Map<string, string> => {
    const texts = new Map<string, string>();
    let last: Glyph | null = null;
    for (const glyph of glyphs) {
        const { note, matrix, text } = glyph;
        if (note === null) continue;
        const size = Math.hypot(matrix[2], matrix[3]);
        const apart = last !== null && Math.hypot(matrix[4] - last.matrix[4] - (last.matrix[0] * last.advance), matrix[5] - last.matrix[5] - (last.matrix[1] * last.advance)) > size * 0.2;
        texts.set(note, `${texts.get(note) ?? ''}${apart ? ' ' : ''}${text}`);
        last = glyph;
    }
    return texts;
};
