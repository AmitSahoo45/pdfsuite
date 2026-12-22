import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream, type PDFDocument, type PDFPage } from 'pdf-lib';

/** Finds how large each image is drawn, by following `cm`, `q`, `Q` and `Do` in the page content. */

type Matrix = [number, number, number, number, number, number];

const multiply = (m: Matrix, n: Matrix): Matrix => [
    (m[0] * n[0]) + (m[1] * n[2]), (m[0] * n[1]) + (m[1] * n[3]),
    (m[2] * n[0]) + (m[3] * n[2]), (m[2] * n[1]) + (m[3] * n[3]),
    (m[4] * n[0]) + (m[5] * n[2]) + n[4], (m[4] * n[1]) + (m[5] * n[3]) + n[5],
];

const isSpace = (byte: number) => byte === 32 || byte === 10 || byte === 13 || byte === 9 || byte === 0 || byte === 12;
const isDelimiter = (byte: number) => byte === 40 || byte === 41 || byte === 60 || byte === 62 || byte === 91 || byte === 93 || byte === 47 || byte === 37 || byte === 123 || byte === 125;

/** Yields names, numbers and operators; strings, dictionaries and inline image data are skipped. */
function* tokens(bytes: Uint8Array): Generator<string> {
    let at = 0;
    while (at < bytes.length) {
        const byte = bytes[at];
        if (isSpace(byte)) {
            at += 1;
        } else if (byte === 37) {
            while (at < bytes.length && bytes[at] !== 10 && bytes[at] !== 13) at += 1;
        } else if (byte === 40) {
            let depth = 1;
            at += 1;
            while (at < bytes.length && depth > 0) {
                if (bytes[at] === 92) at += 1;
                else if (bytes[at] === 40) depth += 1;
                else if (bytes[at] === 41) depth -= 1;
                at += 1;
            }
        } else if (byte === 60 && bytes[at + 1] !== 60) {
            while (at < bytes.length && bytes[at] !== 62) at += 1;
            at += 1;
        } else if (byte !== 47 && isDelimiter(byte)) {
            at += 1;
        } else {
            const start = at;
            at += 1;
            while (at < bytes.length && !isSpace(bytes[at]) && !isDelimiter(bytes[at])) at += 1;
            let token = '';
            for (let index = start; index < at; index += 1) token += String.fromCharCode(bytes[index]);
            if (token === 'ID') {
                // Inline image data ends at "EI" between white space.
                while (at < bytes.length && !(bytes[at] === 69 && bytes[at + 1] === 73 && isSpace(bytes[at - 1]) && (at + 2 >= bytes.length || isSpace(bytes[at + 2])))) at += 1;
                at += 2;
            }
            yield token;
        }
    }
}

const contentOf = (stream: PDFStream): Uint8Array => {
    if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
    return (stream as unknown as { getUnencodedContents?: () => Uint8Array }).getUnencodedContents?.() ?? stream.getContents();
};

const pageContent = (page: PDFPage): Uint8Array => {
    const contents = page.node.Contents();
    const parts: Uint8Array[] = [];
    if (contents instanceof PDFArray) {
        for (let index = 0; index < contents.size(); index += 1) {
            const part = page.doc.context.lookup(contents.get(index));
            if (part instanceof PDFStream) parts.push(contentOf(part));
        }
    } else if (contents instanceof PDFStream) {
        parts.push(contentOf(contents));
    }
    const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length + 1, 0));
    let offset = 0;
    for (const part of parts) {
        joined.set(part, offset);
        joined[offset + part.length] = 10;
        offset += part.length + 1;
    }
    return joined;
};

const decodeName = (token: string) => token.slice(1).replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

/** Largest drawn width and height in points for every image, by reference tag. */
export const findImagePlacements = (doc: PDFDocument): Map<string, { width: number; height: number }> => {
    const found = new Map<string, { width: number; height: number }>();

    const walk = (bytes: Uint8Array, resources: PDFDict | undefined, start: Matrix, depth: number) => {
        const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
        if (!xObjects) return;
        let matrix = start;
        const stack: Matrix[] = [];
        let operands: string[] = [];
        for (const token of tokens(bytes)) {
            if (/^[-+.\d]/.test(token) || token[0] === '/') {
                operands.push(token);
                continue;
            }
            if (token === 'q') stack.push(matrix);
            else if (token === 'Q') matrix = stack.pop() ?? start;
            else if (token === 'cm' && operands.length >= 6) matrix = multiply(operands.slice(-6).map(Number) as Matrix, matrix);
            else if (token === 'Do' && operands.length > 0) {
                const ref = xObjects.get(PDFName.of(decodeName(operands[operands.length - 1])));
                const target = doc.context.lookup(ref);
                if (target instanceof PDFStream) {
                    const subtype = target.dict.get(PDFName.of('Subtype'));
                    if (subtype === PDFName.of('Image') && ref instanceof PDFRef) {
                        const width = Math.hypot(matrix[0], matrix[1]);
                        const height = Math.hypot(matrix[2], matrix[3]);
                        const known = found.get(ref.tag);
                        found.set(ref.tag, { width: Math.max(width, known?.width ?? 0), height: Math.max(height, known?.height ?? 0) });
                    } else if (subtype === PDFName.of('Form') && depth < 8) {
                        const own = target.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
                        const formMatrix = own && own.size() === 6
                            ? own.asArray().map((value) => (value instanceof PDFNumber ? value.asNumber() : 0)) as Matrix
                            : [1, 0, 0, 1, 0, 0] as Matrix;
                        walk(contentOf(target), target.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resources, multiply(formMatrix, matrix), depth + 1);
                    }
                }
            }
            operands = [];
        }
    };

    for (const page of doc.getPages()) {
        try {
            const userUnit = page.node.lookupMaybe(PDFName.of('UserUnit'), PDFNumber)?.asNumber() ?? 1;
            walk(pageContent(page), page.node.Resources(), [userUnit, 0, 0, userUnit, 0, 0], 0);
        } catch {
            // An unreadable page keeps its images as they are.
        }
    }
    return found;
};
