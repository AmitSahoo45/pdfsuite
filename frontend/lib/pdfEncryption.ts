import {
    PDFContext,
    PDFDict,
    PDFDocument,
    PDFName,
    PDFNull,
    PDFObjectParser,
    PDFRef,
    PDFStream,
    ParseSpeeds,
} from 'pdf-lib';

// pdf-lib cannot decrypt. Loading a protected PDF with `ignoreEncryption` and saving it again
// writes a file that no longer opens, or one whose original pages are blank, so the browser-only
// tools refuse protected PDFs up front instead.

export const protectedPdfMessage = (subject = 'This PDF'): string =>
    `${subject} is protected with a password or editing restrictions. Remove the protection and try again.`;

export class ProtectedPdfError extends Error {
    constructor(message: string = protectedPdfMessage()) {
        super(message);
        this.name = 'ProtectedPdfError';
    }
}

export const isProtectedPdfError = (error: unknown): error is ProtectedPdfError =>
    error instanceof Error && error.name === 'ProtectedPdfError';

const HEADER_SEARCH_BYTES = 1024;

const isWhitespace = (byte: number): boolean =>
    byte === 0x00 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x20;

const matchesAt = (bytes: Uint8Array, offset: number, keyword: string): boolean => {
    if (offset < 0 || offset + keyword.length > bytes.length)
        return false;
    for (let index = 0; index < keyword.length; index++) {
        if (bytes[offset + index] !== keyword.charCodeAt(index))
            return false;
    }
    return true;
};

const indexOfKeyword = (bytes: Uint8Array, keyword: string, from: number, to: number): number => {
    const last = Math.min(to, bytes.length) - keyword.length;
    for (let offset = Math.max(0, from); offset <= last; offset++) {
        if (matchesAt(bytes, offset, keyword))
            return offset;
    }
    return -1;
};

const lastIndexOfKeyword = (bytes: Uint8Array, keyword: string): number => {
    for (let offset = bytes.length - keyword.length; offset >= 0; offset--) {
        if (matchesAt(bytes, offset, keyword))
            return offset;
    }
    return -1;
};

const skipWhitespace = (bytes: Uint8Array, offset: number): number => {
    let next = offset;
    while (next < bytes.length && isWhitespace(bytes[next]))
        next++;
    return next;
};

const readInteger = (bytes: Uint8Array, offset: number): { value: number; end: number } | null => {
    let end = offset;
    let value = 0;
    while (end < bytes.length && bytes[end] >= 0x30 && bytes[end] <= 0x39) {
        value = (value * 10) + (bytes[end] - 0x30);
        end++;
        if (end - offset > 15)
            return null;
    }
    return end === offset ? null : { value, end };
};

/** The trailer dictionary of the cross-reference section that starts at `offset`, if one is there. */
const readTrailerDictAt = (bytes: Uint8Array, offset: number): PDFDict | null => {
    if (offset < 0 || offset >= bytes.length)
        return null;

    const start = skipWhitespace(bytes, offset);
    const isTable = matchesAt(bytes, start, 'xref');
    let dictStart: number;
    if (isTable) {
        // Classic table: "xref ... trailer << ... >>".
        const trailer = indexOfKeyword(bytes, 'trailer', start + 4, bytes.length);
        if (trailer < 0)
            return null;
        dictStart = trailer + 'trailer'.length;
    } else {
        // Cross-reference stream: "<number> <generation> obj << /Type /XRef ... >> stream".
        const objectNumber = readInteger(bytes, start);
        const generation = objectNumber && readInteger(bytes, skipWhitespace(bytes, objectNumber.end));
        if (!generation)
            return null;
        const keyword = skipWhitespace(bytes, generation.end);
        if (!matchesAt(bytes, keyword, 'obj'))
            return null;
        dictStart = keyword + 3;
    }

    try {
        const parsed = PDFObjectParser
            .forBytes(bytes.subarray(dictStart), PDFContext.create())
            .parseObject();
        if (isTable)
            return parsed instanceof PDFDict ? parsed : null;
        if (parsed instanceof PDFStream && parsed.dict.get(PDFName.of('Type')) === PDFName.of('XRef'))
            return parsed.dict;
    } catch {
        // Not a readable dictionary: the caller treats the answer as unknown.
    }
    return null;
};

/**
 * Whether the newest trailer of a PDF has an /Encrypt entry, read the way a viewer does: follow
 * the last `startxref` to its cross-reference table or stream.
 *
 * Returns null when that data cannot be read (damaged or truncated file).
 *
 * pdf-lib's own `isEncrypted` is not enough: it lets every cross-reference stream overwrite the
 * trailer it has seen so far, so a linearized ("fast web view") file, whose last stream has no
 * /Encrypt, looks unprotected.
 */
export const readTrailerEncryption = (bytes: Uint8Array): boolean | null => {
    const trailer = readNewestTrailer(bytes);
    if (!trailer)
        return null;
    const encrypt = trailer.get(PDFName.of('Encrypt'));
    return encrypt !== undefined && encrypt !== PDFNull;
};

/** The object number and generation of the newest trailer's /Encrypt dictionary, when it is an indirect object. */
export const readTrailerEncryptRef = (bytes: Uint8Array): { objectNumber: number; generationNumber: number } | null => {
    const encrypt = readNewestTrailer(bytes)?.get(PDFName.of('Encrypt'));
    return encrypt instanceof PDFRef
        ? { objectNumber: encrypt.objectNumber, generationNumber: encrypt.generationNumber }
        : null;
};

/** The trailer dictionary the last `startxref` points to, or null when it cannot be read. */
const readNewestTrailer = (bytes: Uint8Array): PDFDict | null => {
    const startxref = lastIndexOfKeyword(bytes, 'startxref');
    if (startxref < 0)
        return null;
    const target = readInteger(bytes, skipWhitespace(bytes, startxref + 'startxref'.length));
    if (!target)
        return null;

    // Offsets count from the %PDF header, which is not always the first byte of the file.
    const header = indexOfKeyword(bytes, '%PDF-', 0, HEADER_SEARCH_BYTES);
    const offsets = header > 0 ? [header + target.value, target.value] : [target.value];
    for (const offset of offsets) {
        const trailer = readTrailerDictAt(bytes, offset);
        if (trailer)
            return trailer;
    }
    return null;
};

/**
 * Loads a PDF for a tool that rewrites it with pdf-lib.
 * Throws ProtectedPdfError when the file is encrypted (open password or owner restrictions).
 */
export const loadUnprotectedPdf = async (data: Uint8Array | ArrayBuffer): Promise<PDFDocument> => {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (readTrailerEncryption(bytes) === true)
        throw new ProtectedPdfError();

    // pdf-lib rests after every 100 objects to keep a page responsive. In a worker that only adds seconds to a long file.
    const parseSpeed = typeof document === 'undefined' ? ParseSpeeds.Fastest : ParseSpeeds.Slow;
    const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true, parseSpeed });
    if (pdfDoc.isEncrypted)
        throw new ProtectedPdfError();
    return pdfDoc;
};
