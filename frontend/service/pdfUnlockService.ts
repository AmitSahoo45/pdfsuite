import { readTrailerEncryption } from '@/lib/pdfEncryption';
import { savePdf } from '@/lib/savePdf';
import { throwIfAborted } from '@/service/processing';

// pdf-lib cannot decrypt, so Unlock uses @cantoo/pdf-lib (a pdf-lib fork with the pdf.js
// decryption code: RC4 40/128, AES-128, AES-256 R5/R6). It is loaded on demand so the other
// tools never ship it.

export type UnlockErrorCode = 'not-protected' | 'password-required' | 'password-incorrect' | 'unsupported';

export class UnlockPdfError extends Error {
    readonly code: UnlockErrorCode;

    constructor(code: UnlockErrorCode, message: string) {
        super(message);
        this.name = 'UnlockPdfError';
        this.code = code;
    }
}

export const isUnlockPdfError = (error: unknown): error is UnlockPdfError =>
    error instanceof Error && error.name === 'UnlockPdfError';

const toUnlockError = (error: unknown, password: string): UnlockPdfError | null => {
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'NEEDS PASSWORD' || (message === 'Password incorrect' && password === ''))
        return new UnlockPdfError('password-required', 'This PDF needs a password to open. Enter it and try again.');
    if (message === 'Password incorrect')
        return new UnlockPdfError('password-incorrect', 'The password is incorrect.');
    if (/unknown encryption method|unsupported encryption algorithm|invalid key length/i.test(message))
        return new UnlockPdfError('unsupported', 'This PDF uses an encryption method that cannot be removed here.');
    return null;
};

export interface UnlockPdfOptions {
    /** The open (user) password, or the owner password. Empty for files with editing restrictions only. */
    password?: string;
    signal?: AbortSignal;
}

/** Returns the PDF re-saved without encryption. Throws UnlockPdfError for password/format problems. */
export const unlockPdfBytes = async (
    data: Uint8Array | ArrayBuffer,
    { password = '', signal }: UnlockPdfOptions = {},
): Promise<Uint8Array> => {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    throwIfAborted(signal);

    if (readTrailerEncryption(bytes) === false)
        throw new UnlockPdfError('not-protected', 'This PDF is not protected.');

    const { PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFRef, PDFStream } = await import('@cantoo/pdf-lib');
    throwIfAborted(signal);

    let pdfDoc;
    try {
        pdfDoc = await PDFDocument.load(bytes, { password, updateMetadata: false });
    } catch (error) {
        throw toUnlockError(error, password) ?? error;
    }
    throwIfAborted(signal);

    // The parser keeps the source's cross-reference streams and linearization dictionary as
    // ordinary objects. Saved again, a stale XRef stream still says /Encrypt, and pdf-lib (so
    // Merge/Split/Edit) would read the unlocked file as protected. Drop them and the Encrypt dict.
    const { context } = pdfDoc;
    const encryptRefs = [context.trailerInfo.Encrypt];
    for (const [ref, object] of context.enumerateIndirectObjects()) {
        // A linearized file's first cross-reference stream is not decryptable, so the parser keeps
        // it as raw bytes.
        if (object instanceof PDFInvalidObject) {
            const raw = new Uint8Array(object.sizeInBytes());
            object.copyBytesInto(raw, 0);
            if (/\/Type\s*\/(XRef|ObjStm)\b/.test(new TextDecoder('latin1').decode(raw.subarray(0, 4096))))
                context.delete(ref);
            continue;
        }
        const dict = object instanceof PDFStream ? object.dict : object instanceof PDFDict ? object : null;
        if (!dict)
            continue;
        const type = dict.get(PDFName.of('Type'));
        if (type === PDFName.of('XRef') || type === PDFName.of('ObjStm') || dict.has(PDFName.of('Linearized'))) {
            encryptRefs.push(dict.get(PDFName.of('Encrypt')));
            context.delete(ref);
        }
    }
    for (const ref of encryptRefs) {
        if (ref instanceof PDFRef)
            context.delete(ref);
    }
    context.trailerInfo.Encrypt = undefined;

    const output = await savePdf(pdfDoc, { useObjectStreams: false });
    throwIfAborted(signal);

    if (readTrailerEncryption(output) !== false)
        throw new UnlockPdfError('unsupported', 'The protection could not be removed from this PDF.');
    return output;
};

export const unlockedFilename = (filename: string): string => {
    const base = filename.replace(/\.pdf$/i, '') || 'document';
    return `${base}_unlocked.pdf`;
};
