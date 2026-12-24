import type { PdfjsDocument, PdfjsPage } from './pdfjs';
import type { Area, Glyph, Room } from './placedText';
import { loadLetters } from './reader';

/** An area on the displayed page, as fractions from its top left corner. */
export interface TextMatch {
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    text: string;
    /** Found only in a comment that shows something else, such as its author. The comment goes, and nothing is covered. */
    comment?: true;
}

export interface FindOptions {
    terms: string[];
    matchCase?: boolean;
    wholeWords?: boolean;
    patterns?: PatternId[];
}

export const PATTERNS = {
    email: { label: 'Email addresses', regex: /[\p{L}\d._%+-]+@[\p{L}\d-]+(\.[\p{L}\d-]+)+/giu },
    phone: { label: 'Phone numbers', regex: /(?<![\d.,])(\+\d{1,3}[\s-]?)?(\(\d{2,5}\)[\s-]?)?\d{2,5}([\s-]?\d{2,5}){1,4}(?![\d.,]\d)/g },
    card: { label: 'Card numbers', regex: /(?<!\d)(\d[ -]?){13,19}(?!\d)/g },
    iban: { label: 'IBAN bank accounts', regex: /\b[A-Z]{2}\d{2}(\s?[A-Z\d]{4}){3,7}(\s?[A-Z\d]{1,3})?\b/g },
    ssn: { label: 'US social security numbers', regex: /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/g },
    aadhaar: { label: 'Aadhaar numbers', regex: /(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)/g },
    pan: { label: 'PAN (India)', regex: /\b[A-Z]{5}\d{4}[A-Z]\b/g },
} as const;

export type PatternId = keyof typeof PATTERNS;

/** Checksum that every real card number passes, so other long numbers are left alone. */
const passesLuhn = (text: string): boolean => {
    const digits = text.replace(/\D/g, '');
    let sum = 0;
    [...digits].reverse().forEach((digit, index) => {
        const value = Number(digit) * (index % 2 === 1 ? 2 : 1);
        sum += value > 9 ? value - 9 : value;
    });
    return digits.length >= 13 && sum % 10 === 0;
};

const accepts = (pattern: PatternId, text: string): boolean => {
    const digits = text.replace(/\D/g, '').length;
    if (pattern === 'card') return passesLuhn(text);
    if (pattern === 'phone') return digits >= 9 && digits <= 15 && !/^\d{4}-\d{2}-\d{2}$/.test(text);
    return true;
};

const escape = (text: string) => text.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** pdf.js puts spaces between letters that stand far apart: "J a n e". */
const spacedOut = (term: string) => `(?<!\\S)${Array.from(term.replace(/\s/g, ''), escape).join('\\s+')}(?!\\S)`;

const expressions = ({ terms, matchCase, wholeWords, patterns = [] }: FindOptions): { regex: RegExp; pattern?: PatternId }[] => [
    ...terms.filter((term) => term.trim()).map((term) => ({
        regex: new RegExp(`${wholeWords ? `(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])` : escape(term)}|${spacedOut(term)}`, `gu${matchCase ? '' : 'i'}`),
    })),
    ...patterns.map((pattern) => ({ regex: new RegExp(PATTERNS[pattern].regex.source, PATTERNS[pattern].regex.flags), pattern })),
];

/** Web addresses are full of page numbers and versions, such as "react@18.2.0". */
const fitsAddress = (pattern: PatternId, found: string, address: string): boolean =>
    (pattern === 'email' ? /\.\p{L}+$/u.test(found) : pattern === 'phone' && /^(tel|sms|callto):/i.test(address));

/** Makes a search that gives every place in a text, or in the address of a link, where something was found. */
export const searchFor = (options: FindOptions) => {
    const searches = expressions(options);
    return (text: string, isAddress = false): RegExpExecArray[] => searches.flatMap(({ regex, pattern }) => [...text.matchAll(regex)]
        .filter((found) => found[0] && (!pattern || (accepts(pattern, found[0]) && (!isAddress || fitsAddress(pattern, found[0], text))))));
};

/** Letters can lean over their own width a little. */
const ROOM: Room = { side: 0.18, below: 0.28, above: 0.94 };

/** What pdf.js tells about a form field, link or comment. */
interface Note {
    id: string;
    subtype: string;
    rect: number[];
    hasAppearance: boolean;
    fieldValue?: string | string[] | null;
    defaultFieldValue?: string | string[] | null;
    options?: { exportValue: string; displayValue: string }[];
    titleObj?: { str: string };
    contentsObj?: { str: string };
    unsafeUrl?: string;
}

const readAddress = (address: string): string => {
    try {
        return decodeURIComponent(address);
    } catch {
        return address;
    }
};

const textsOf = ({ fieldValue, defaultFieldValue, options = [], titleObj, contentsObj }: Note): string[] =>
    [fieldValue, defaultFieldValue, options.flatMap(({ exportValue, displayValue }) => [exportValue, displayValue]), titleObj?.str, contentsObj?.str]
        // "Off" is how a file writes an empty tick box.
        .flat().filter((text): text is string => Boolean(text) && text !== 'Off');

interface ReadPage {
    content: Awaited<ReturnType<PdfjsPage['getTextContent']>>;
    notes: Note[];
    /** What fields, stamps and signatures show. */
    shown: Map<string, string>;
}

/** Pages that were read before, so that the next letter somebody types does not start all over. */
const readBefore = new WeakMap<PdfjsDocument, Map<number, ReadPage>>();

/**
 * Finds text on every page and returns the boxes to cover, one for each line a match touches. Form fields, links and
 * stamps that hold a match are covered whole. `stopped` tells that nobody waits for the answer any more.
 */
export const findText = async (doc: PdfjsDocument, options: FindOptions, stopped: () => boolean = () => false): Promise<TextMatch[]> => {
    const search = searchFor(options);
    const matches: TextMatch[] = [];
    if (options.terms.every((term) => !term.trim()) && !options.patterns?.length) return matches;
    const { drawnInNotes, join, placeText, readGlyphs } = await loadLetters();
    const read = readBefore.get(doc) ?? new Map<number, ReadPage>();
    readBefore.set(doc, read);
    for (let index = 0; index < doc.numPages && !stopped(); index += 1) {
        let page: PdfjsPage | undefined;
        let glyphs: Glyph[] | undefined;
        let known = read.get(index);
        if (!known) {
            page = await doc.getPage(index + 1);
            const content = await page.getTextContent();
            // The window of a comment only repeats the comment.
            const notes: Note[] = (await page.getAnnotations({ intent: 'any' })).filter(({ subtype }: Note) => subtype !== 'Popup');
            if (notes.some(({ hasAppearance }) => hasAppearance)) glyphs = await readGlyphs(page);
            known = { content, notes, shown: drawnInNotes(glyphs ?? []) };
            read.set(index, known);
        }
        const { content, notes, shown } = known;
        const { items } = content;

        // One long text, with a note of which piece each letter came from.
        let text = '';
        const origin: { item: number; at: number }[] = [];
        items.forEach((item, position) => {
            if (!('str' in item)) return;
            for (let at = 0; at < item.str.length; at += 1) origin.push({ item: position, at });
            text += item.str;
            if (item.hasEOL) {
                text += ' ';
                origin.push({ item: -1, at: 0 });
            }
        });

        const found = search(text);
        const inNotes = notes.flatMap((note) => {
            const { unsafeUrl: address } = note;
            const [match] = [...textsOf(note).flatMap((held) => search(held)), ...(address ? [address, readAddress(address)] : []).flatMap((held) => search(held, true))];
            const [drawn] = search(shown.get(note.id) ?? '');
            return match || drawn ? [{ note, text: (match ?? drawn)[0], isComment: !drawn && note.subtype !== 'Widget' && note.subtype !== 'Link' }] : [];
        });
        if (found.length + inNotes.length === 0) {
            page?.cleanup();
            continue;
        }
        page ??= await doc.getPage(index + 1);
        const viewport = page.getViewport({ scale: 1 });
        const own: TextMatch[] = [];
        const add = (area: Area, match: string, isComment = false) => {
            const [left, right] = [area.left, area.right].map((x) => Math.min(viewport.width, Math.max(0, x)) / viewport.width);
            const [top, bottom] = [area.top, area.bottom].map((y) => Math.min(viewport.height, Math.max(0, y)) / viewport.height);
            own.push({ page: index, x: left, y: top, width: right - left, height: bottom - top, text: match, ...(isComment ? { comment: true } : {}) });
        };

        const places = found.length > 0 ? placeText(content, glyphs ?? await readGlyphs(page), viewport, ROOM) : [];
        for (const match of found) {
            const areas = new Map<number, Area>();
            for (let at = match.index; at < match.index + match[0].length; at += 1) {
                const { item, at: letter } = origin[at];
                const area = places[item]?.letters[letter];
                const before = areas.get(item);
                if (area) areas.set(item, before ? join([before, area]) : area);
            }
            for (const area of areas.values()) add(area, match[0]);
        }

        for (const { note, text: match, isComment } of inNotes) {
            const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(note.rect);
            const area = { left: Math.min(x1, x2), right: Math.max(x1, x2), top: Math.min(y1, y2), bottom: Math.max(y1, y2) };
            // A page with a box loses all its links. A link over words that are covered needs no box of its own.
            const covered = own.some(({ x, y, width, height, comment }) => !comment && area.left < (x + width) * viewport.width && area.right > x * viewport.width && area.top < (y + height) * viewport.height && area.bottom > y * viewport.height);
            if (note.subtype !== 'Link' || !covered) add(area, match, isComment);
        }
        matches.push(...own);
        page.cleanup();
    }
    return matches;
};
