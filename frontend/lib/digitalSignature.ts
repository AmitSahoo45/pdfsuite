import { PDFDict, PDFName, type PDFDocument } from 'pdf-lib';

export const SIGNATURE_WARNING = 'This PDF had a digital signature. It is not valid in the new file, so ask the person who signed to sign again.';

/** Whether a signature field holds a certificate-based signature. Saving the file again breaks it. */
export const hasDigitalSignature = (doc: PDFDocument): boolean =>
    doc.context.enumerateIndirectObjects().some(([, field]) => {
        if (!(field instanceof PDFDict) || field.get(PDFName.of('FT')) !== PDFName.of('Sig')) return false;
        const value = doc.context.lookup(field.get(PDFName.of('V')));
        return value instanceof PDFDict && value.has(PDFName.of('ByteRange'));
    });
