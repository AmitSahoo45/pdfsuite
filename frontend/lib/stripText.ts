import { PDFDict, PDFName, PDFRef, PDFStream, type PDFDocument, type PDFPage } from 'pdf-lib';

import { contentOf, decodeName, formMatrix, multiply, pageContent, tokens, type Matrix } from './contentStream';

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

interface Stripped {
    content: Uint8Array;
    /** Set when the content needs other resources than before. */
    resources?: PDFDict;
    /** Says what was taken out: equal for equal cuts in the same content. */
    key: string;
}

interface Known {
    /** The copies made so far, so that pages that lose the same text from a drawing share one. */
    copies: Map<string, PDFRef>;
    /** Drawings without any text, also in the drawings inside them. A page can use one very often. */
    textless: Set<string>;
}

const knownDrawings = new WeakMap<PDFDocument, Known>();

/**
 * Takes text out of a page and leaves pictures, lines and colours. `keep` gets the start of each
 * piece of text in PDF coordinates and can save it. Used where new text is drawn in its place.
 *
 * Other pages, and other places on this page, can use the same drawings and resources. A drawing
 * that loses text is therefore copied, and only the place it was found in gets the copy.
 */
export const stripText = (doc: PDFDocument, page: PDFPage, keep: (x: number, y: number) => boolean = () => false): void => {
    const { copies: made, textless } = knownDrawings.get(doc) ?? { copies: new Map(), textless: new Set() } satisfies Known;
    knownDrawings.set(doc, { copies: made, textless });

    const copyOf = (ref: PDFRef, original: PDFStream, { content, resources, key }: Stripped): PDFRef => {
        const known = made.get(`${ref.tag} ${key}`);
        if (known) return known;
        const copy = doc.context.flateStream(content);
        for (const [entry, value] of original.dict.entries())
            if (entry !== PDFName.of('Filter') && entry !== PDFName.of('DecodeParms')) copy.dict.set(entry, value);
        if (resources) copy.dict.set(PDFName.of('Resources'), resources);
        const copied = doc.context.register(copy);
        made.set(`${ref.tag} ${key}`, copied);
        return copied;
    };

    /** Null when there was nothing to take out. `inside` lists the drawings around this content, and `sawText` hears of every text in it. */
    const rewrite = (bytes: Uint8Array, resources: PDFDict | undefined, start: Matrix, inside: PDFRef[], sawText: () => void): Stripped | null => {
        const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
        const cuts: { start: number; end: number; put: string }[] = [];
        const copies = new Map<PDFName, PDFRef>();
        let matrix = start;
        const stack: Matrix[] = [];
        let line = IDENTITY;
        let leading = 0;
        let moved = true;
        let kept = false;
        let operands: string[] = [];
        let from = -1;

        const move = (x: number, y: number) => {
            line = multiply([1, 0, 0, 1, x, y], line);
            moved = true;
        };
        const drop = (): boolean => {
            sawText();
            if (moved) {
                const at = multiply(line, matrix);
                kept = keep(at[4], at[5]);
                moved = false;
            }
            return !kept;
        };

        for (const { text, start: at, end } of tokens(bytes)) {
            if (!text || /^[-+.\d]/.test(text) || text[0] === '/') {
                if (from < 0) from = at;
                operands.push(text);
                continue;
            }
            const numbers = operands.map(Number);
            switch (text) {
                case 'q': stack.push(matrix); break;
                case 'Q': matrix = stack.pop() ?? start; break;
                case 'cm': if (numbers.length >= 6) matrix = multiply(numbers.slice(-6) as Matrix, matrix); break;
                case 'BT': line = IDENTITY; moved = true; break;
                case 'Tm': if (numbers.length >= 6) { line = numbers.slice(-6) as Matrix; moved = true; } break;
                case 'TL': leading = numbers.at(-1) ?? 0; break;
                case 'TD': leading = -(numbers.at(-1) ?? 0); move(numbers.at(-2) ?? 0, numbers.at(-1) ?? 0); break;
                case 'Td': move(numbers.at(-2) ?? 0, numbers.at(-1) ?? 0); break;
                case 'T*': move(0, -leading); break;
                case 'Tj':
                case 'TJ': if (drop()) cuts.push({ start: from < 0 ? at : from, end, put: '' }); break;
                case "'":
                case '"': move(0, -leading); if (drop()) cuts.push({ start: from < 0 ? at : from, end, put: 'T* ' }); break;
                case 'Do': {
                    const ref = xObjects?.get(PDFName.of(decodeName(operands.at(-1) ?? '/')));
                    const target = ref && doc.context.lookup(ref);
                    if (!(ref instanceof PDFRef) || !(target instanceof PDFStream) || textless.has(ref.tag)) break;
                    if (target.dict.get(PDFName.of('Subtype')) !== PDFName.of('Form')) break;
                    // Not read, so nobody knows.
                    if (inside.includes(ref) || inside.length > 8) { sawText(); break; }
                    const own = target.dict.lookupMaybe(PDFName.of('Resources'), PDFDict);
                    let hasText = false;
                    const changed = rewrite(contentOf(target), own ?? resources, multiply(formMatrix(target), matrix), [...inside, ref], () => { hasText = true; });
                    if (hasText) sawText();
                    // Without its own resources, a name in it can mean another drawing on another page.
                    else if (own) textless.add(ref.tag);
                    if (!changed) break;
                    const name = xObjects!.uniqueKey('Copy');
                    copies.set(name, copyOf(ref, target, changed));
                    cuts.push({ start: from, end, put: `${name.asString()} Do` });
                    break;
                }
                default:
            }
            operands = [];
            from = -1;
        }

        if (cuts.length === 0) return null;
        const out = new Uint8Array(bytes.length + cuts.reduce((sum, { put }) => sum + put.length + 1, 0));
        let read = 0;
        let write = 0;
        for (const cut of cuts) {
            out.set(bytes.subarray(read, cut.start), write);
            write += cut.start - read;
            for (const letter of `${cut.put} `) out[write++] = letter.charCodeAt(0);
            read = cut.end;
        }
        out.set(bytes.subarray(read), write);
        const content = out.slice(0, write + bytes.length - read);
        const key = [...cuts.map((cut) => cut.start), ...copies.values()].join();
        if (!resources || !xObjects || copies.size === 0) return { content, key };

        const names = xObjects.clone();
        for (const [name, ref] of copies) names.set(name, ref);
        const own = resources.clone();
        own.set(PDFName.of('XObject'), names);
        return { content, resources: own, key };
    };

    const changed = rewrite(pageContent(page), page.node.Resources(), IDENTITY, [], () => { });
    if (!changed) return;
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(changed.content)));
    if (changed.resources) page.node.set(PDFName.of('Resources'), changed.resources);
};
