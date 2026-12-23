import { PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream, type PDFDocument, type PDFPage } from 'pdf-lib';

import { contentOf, decodeName, formMatrix, multiply, pageContent, tokens, type Matrix } from './contentStream';

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/**
 * Takes text out of a page and leaves pictures, lines and colours. `keep` gets the start of each
 * piece of text in PDF coordinates and can save it. Used where new text is drawn in its place.
 */
export const stripText = (doc: PDFDocument, page: PDFPage, keep: (x: number, y: number) => boolean = () => false): void => {
    const done = new Set<string>();

    const rewrite = (bytes: Uint8Array, resources: PDFDict | undefined, start: Matrix, depth: number): Uint8Array => {
        const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
        const cuts: { start: number; end: number; put: string }[] = [];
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
                    if (!(ref instanceof PDFRef) || !(target instanceof PDFStream) || done.has(ref.tag) || depth > 8) break;
                    if (target.dict.get(PDFName.of('Subtype')) !== PDFName.of('Form')) break;
                    done.add(ref.tag);
                    const inner = target.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resources;
                    const changed = rewrite(contentOf(target), inner, multiply(formMatrix(target), matrix), depth + 1);
                    const dict = target.dict.clone(doc.context);
                    dict.delete(PDFName.of('Filter'));
                    dict.delete(PDFName.of('DecodeParms'));
                    dict.set(PDFName.of('Length'), doc.context.obj(changed.length));
                    doc.context.assign(ref, PDFRawStream.of(dict, changed));
                    break;
                }
                default:
            }
            operands = [];
            from = -1;
        }

        const out = new Uint8Array(bytes.length + cuts.length * 4);
        let read = 0;
        let write = 0;
        for (const cut of cuts) {
            out.set(bytes.subarray(read, cut.start), write);
            write += cut.start - read;
            for (const letter of `${cut.put} `) out[write++] = letter.charCodeAt(0);
            read = cut.end;
        }
        out.set(bytes.subarray(read), write);
        return out.slice(0, write + bytes.length - read);
    };

    const changed = rewrite(pageContent(page), page.node.Resources(), IDENTITY, 0);
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(changed)));
};
