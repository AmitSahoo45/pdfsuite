import { PDFArray, PDFName, PDFNumber, PDFRawStream, PDFStream, decodePDFRawStream, type PDFPage } from 'pdf-lib';

export type Matrix = [number, number, number, number, number, number];

export const multiply = (m: Matrix, n: Matrix): Matrix => [
    (m[0] * n[0]) + (m[1] * n[2]), (m[0] * n[1]) + (m[1] * n[3]),
    (m[2] * n[0]) + (m[3] * n[2]), (m[2] * n[1]) + (m[3] * n[3]),
    (m[4] * n[0]) + (m[5] * n[2]) + n[4], (m[4] * n[1]) + (m[5] * n[3]) + n[5],
];

const isSpace = (byte: number) => byte === 32 || byte === 10 || byte === 13 || byte === 9 || byte === 0 || byte === 12;
const isDelimiter = (byte: number) => byte === 40 || byte === 41 || byte === 60 || byte === 62 || byte === 91 || byte === 93 || byte === 47 || byte === 37 || byte === 123 || byte === 125;

export interface Token {
    /** The text of names, numbers and operators; empty for strings, arrays and dictionaries. */
    text: string;
    start: number;
    end: number;
}

/** Reads a content stream piece by piece. Inline image data is skipped. */
export function* tokens(bytes: Uint8Array): Generator<Token> {
    let at = 0;
    while (at < bytes.length) {
        const byte = bytes[at];
        if (isSpace(byte)) {
            at += 1;
        } else if (byte === 37) {
            while (at < bytes.length && bytes[at] !== 10 && bytes[at] !== 13) at += 1;
        } else if (byte === 40) {
            const start = at;
            let depth = 1;
            at += 1;
            while (at < bytes.length && depth > 0) {
                if (bytes[at] === 92) at += 1;
                else if (bytes[at] === 40) depth += 1;
                else if (bytes[at] === 41) depth -= 1;
                at += 1;
            }
            yield { text: '', start, end: at };
        } else if (byte === 60 && bytes[at + 1] !== 60) {
            const start = at;
            while (at < bytes.length && bytes[at] !== 62) at += 1;
            at += 1;
            yield { text: '', start, end: at };
        } else if (byte !== 47 && isDelimiter(byte)) {
            at += 1;
            yield { text: '', start: at - 1, end: at };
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
            yield { text: token, start, end: at };
        }
    }
}

export const contentOf = (stream: PDFStream): Uint8Array => {
    if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
    return (stream as unknown as { getUnencodedContents?: () => Uint8Array }).getUnencodedContents?.() ?? stream.getContents();
};

export const pageContent = (page: PDFPage): Uint8Array => {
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

export const decodeName = (token: string) => token.slice(1).replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

/** Every name in a content stream. Also reads what looks like one inside of text and pictures, so it finds too many rather than too few. */
export const namesIn = (bytes: Uint8Array): Set<PDFName> => {
    const found = new Set<string>();
    for (let at = bytes.indexOf(47); at >= 0; at = bytes.indexOf(47, at)) {
        const start = at + 1;
        at = start;
        while (at < bytes.length && !isSpace(bytes[at]) && !isDelimiter(bytes[at])) at += 1;
        found.add(String.fromCharCode(...bytes.subarray(start, Math.min(at, start + 200))));
    }
    return new Set([...found].map((text) => PDFName.of(text)));
};

export const formMatrix = (form: PDFStream): Matrix => {
    const own = form.dict.lookupMaybe(PDFName.of('Matrix'), PDFArray);
    return own && own.size() === 6
        ? own.asArray().map((value) => (value instanceof PDFNumber ? value.asNumber() : 0)) as Matrix
        : [1, 0, 0, 1, 0, 0];
};
