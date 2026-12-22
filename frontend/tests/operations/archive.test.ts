import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFStream, StandardFonts, cmyk } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import * as pdfa from '@/service/operations/pdf-to-pdfa';

import { asFile, makePdf, only, quiet, textOf } from './helpers';

const N = PDFName.of;

/** The PDF/A-2b rules that ordinary files break most often. */
const violations = async (bytes: Uint8Array): Promise<string[]> => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const found: string[] = [];
    if (!doc.context.trailerInfo.ID) found.push('no file ID');
    const metadata = doc.catalog.lookup(N('Metadata'));
    if (!(metadata instanceof PDFRawStream) || metadata.dict.has(N('Filter'))) found.push('metadata');
    else if (!new TextDecoder().decode(metadata.contents).includes('<pdfaid:part>2</pdfaid:part>')) found.push('pdfaid');
    if (!(doc.catalog.lookupMaybe(N('OutputIntents'), PDFArray)?.lookup(0) instanceof PDFDict)) found.push('output intent');
    for (const [, object] of doc.context.enumerateIndirectObjects()) {
        const dict = object instanceof PDFStream ? object.dict : object;
        if (!(dict instanceof PDFDict)) continue;
        if (dict.lookup(N('Type')) === N('Font') && !['/Type0', '/Type3'].includes(String(dict.lookup(N('Subtype'))))) {
            const descriptor = dict.lookupMaybe(N('FontDescriptor'), PDFDict);
            if (!descriptor || !['FontFile', 'FontFile2', 'FontFile3'].some((key) => descriptor.has(N(key)))) found.push(`font ${dict.lookup(N('BaseFont'))}`);
        }
        if (['/JavaScript', '/Launch'].includes(String(dict.lookup(N('S'))))) found.push('script');
        if (String(dict.lookup(N('Filter')) ?? '').includes('LZW')) found.push('LZW');
    }
    return found;
};

describe('pdf to pdf/a', () => {
    it('embeds a stand-in for Helvetica and keeps real text', async () => {
        const { outputs, warnings, facts } = await pdfa.run([asFile(await makePdf(['Quarterly report']))], pdfa.DEFAULT_PDF_TO_PDFA_OPTIONS, quiet);
        expect(warnings).toEqual([]);
        expect(facts?.[0].value).toBe('PDF/A-2b');
        expect(await textOf(only(outputs))).toEqual(['Quarterly report']);
        // Everything that is still used must follow the rules.
        const kept = await PDFDocument.load(only(outputs));
        const copy = await PDFDocument.create();
        (await copy.copyPages(kept, [0])).forEach((page) => copy.addPage(page));
        expect(await violations(only(outputs))).toEqual([]);
        expect((await violations(await copy.save())).filter((entry) => entry.startsWith('font'))).toEqual([]);
    });

    it('turns pages with other missing fonts or ink colours into pictures with text', async () => {
        const doc = await PDFDocument.create();
        doc.addPage([400, 400]).drawText('Times text', { x: 50, y: 300, size: 20, font: await doc.embedFont(StandardFonts.TimesRoman) });
        doc.addPage([400, 400]).drawText('Ink text', { x: 50, y: 300, size: 20, font: await doc.embedFont(StandardFonts.Helvetica), color: cmyk(1, 0, 0, 0) });
        const { outputs, warnings } = await pdfa.run([asFile(await doc.save())], { dpi: 100 }, quiet);
        expect(warnings?.[0]).toMatch(/2 pages use fonts that are missing from the file and printing inks/);
        expect(await textOf(only(outputs))).toEqual(['Times text', 'Ink text']);
    });

    it('takes out scripts and sets annotation flags', async () => {
        const doc = await PDFDocument.load(await makePdf(['Links']));
        doc.addJavaScript('hello', 'app.alert(1)');
        const link = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 100, 100], A: { S: 'Launch', F: 'calc' } }));
        doc.getPage(0).node.set(N('Annots'), doc.context.obj([link]));
        const { outputs } = await pdfa.run([asFile(await doc.save())], pdfa.DEFAULT_PDF_TO_PDFA_OPTIONS, quiet);
        const clean = await PDFDocument.load(only(outputs));
        const annotation = clean.getPage(0).node.Annots()!.lookup(0, PDFDict);
        expect(annotation.has(N('A'))).toBe(false);
        expect(annotation.lookup(N('F'), PDFNumber).asNumber()).toBe(4);
        expect(clean.catalog.lookupMaybe(N('Names'), PDFDict)?.has(N('JavaScript'))).toBeFalsy();
    });
});
