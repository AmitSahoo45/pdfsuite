import { PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFDocument } from 'pdf-lib';

import { contentOf, decodeName, formMatrix, multiply, pageContent, tokens, type Matrix } from './contentStream';

/** Finds how large each image is drawn, by following `cm`, `q`, `Q` and `Do` in the page content. */

/** Largest drawn width and height in points for every image, by reference tag. */
export const findImagePlacements = (doc: PDFDocument): Map<string, { width: number; height: number }> => {
    const found = new Map<string, { width: number; height: number }>();

    const walk = (bytes: Uint8Array, resources: PDFDict | undefined, start: Matrix, depth: number) => {
        const xObjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
        if (!xObjects) return;
        let matrix = start;
        const stack: Matrix[] = [];
        let operands: string[] = [];
        for (const { text: token } of tokens(bytes)) {
            if (!token || /^[-+.\d]/.test(token) || token[0] === '/') {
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
                        walk(contentOf(target), target.dict.lookupMaybe(PDFName.of('Resources'), PDFDict) ?? resources, multiply(formMatrix(target), matrix), depth + 1);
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
