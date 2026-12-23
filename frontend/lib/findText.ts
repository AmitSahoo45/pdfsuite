import type { PdfjsDocument } from './pdfjs';

/** An area on the displayed page, as fractions from its top left corner. */
export interface TextMatch {
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    text: string;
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

const expressions = ({ terms, matchCase, wholeWords, patterns = [] }: FindOptions): { regex: RegExp; pattern?: PatternId }[] => [
    ...terms.filter((term) => term.trim()).map((term) => ({
        regex: new RegExp(wholeWords ? `(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])` : escape(term), `gu${matchCase ? '' : 'i'}`),
    })),
    ...patterns.map((pattern) => ({ regex: new RegExp(PATTERNS[pattern].regex.source, PATTERNS[pattern].regex.flags), pattern })),
];

/** Finds text on every page and returns the boxes to cover, one for each line a match touches. */
export const findText = async (doc: PdfjsDocument, options: FindOptions): Promise<TextMatch[]> => {
    const searches = expressions(options);
    const matches: TextMatch[] = [];
    if (searches.length === 0) return matches;
    for (let index = 0; index < doc.numPages; index += 1) {
        const page = await doc.getPage(index + 1);
        const viewport = page.getViewport({ scale: 1 });
        const { items } = await page.getTextContent();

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

        for (const { regex, pattern } of searches) {
            for (const found of text.matchAll(regex)) {
                if (!found[0] || (pattern && !accepts(pattern, found[0]))) continue;
                const spans = new Map<number, { from: number; to: number }>();
                for (let at = found.index; at < found.index + found[0].length; at += 1) {
                    const { item, at: letter } = origin[at];
                    if (item < 0) continue;
                    const span = spans.get(item);
                    if (span) span.to = letter + 1;
                    else spans.set(item, { from: letter, to: letter + 1 });
                }
                for (const [position, span] of spans) {
                    const item = items[position];
                    if (!('str' in item) || !item.str.slice(span.from, span.to).trim()) continue;
                    // Letters differ in width, so a little is added on both sides.
                    const rtl = item.dir === 'rtl';
                    const size = Math.hypot(item.transform[2], item.transform[3]);
                    const share = item.width / item.str.length;
                    const slack = span.from === 0 && span.to === item.str.length ? 0.5 : Math.max(size * 0.18, 1);
                    const from = (rtl ? item.str.length - span.to : span.from) * share;
                    const to = (rtl ? item.str.length - span.from : span.to) * share;
                    const length = Math.hypot(item.transform[0], item.transform[1]) || 1;
                    const [ux, uy] = [item.transform[0] / length, item.transform[1] / length];
                    const [vx, vy] = [-uy, ux];
                    const corners = ([[from - slack, -size * 0.28], [to + slack, -size * 0.28], [from - slack, size * 0.95], [to + slack, size * 0.95]] as const)
                        .map(([along, up]) => viewport.convertToViewportPoint(item.transform[4] + (ux * along) + (vx * up), item.transform[5] + (uy * along) + (vy * up)));
                    const left = Math.max(0, Math.min(...corners.map(([x]) => x)));
                    const right = Math.min(viewport.width, Math.max(...corners.map(([x]) => x)));
                    const top = Math.max(0, Math.min(...corners.map(([, y]) => y)));
                    const bottom = Math.min(viewport.height, Math.max(...corners.map(([, y]) => y)));
                    if (right > left && bottom > top)
                        matches.push({ page: index, x: left / viewport.width, y: top / viewport.height, width: (right - left) / viewport.width, height: (bottom - top) / viewport.height, text: found[0] });
                }
            }
        }
        page.cleanup();
    }
    return matches;
};
