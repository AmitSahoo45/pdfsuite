import { PDFArray, PDFDict, PDFName, PDFRef, rgb, type PDFDocument } from 'pdf-lib';

import { viewportRectToPdfDraw } from '@/lib/editCoords';
import { hexToRgb } from '@/lib/editOverlayUtils';
import { findText, type FindOptions, type PatternId } from '@/lib/findText';
import type { PlacedWord } from '@/lib/invisibleText';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { openPdfjs } from '@/lib/pdfjs';
import { replaceByPicture, wordsOnPage } from '@/lib/pictureText';
import { runQpdf } from '@/lib/qpdf';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pdfOutput, readBytes } from './shared';

export interface RedactArea {
    page: number;
    /** Fractions of the displayed page, from the top left. */
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface RedactOptions {
    /** Areas drawn by hand, by file index. */
    areas: Record<number, RedactArea[]>;
    terms: string[];
    patterns: PatternId[];
    matchCase: boolean;
    wholeWords: boolean;
    color: string;
    /** Remove title, author, comments, attachments and other hidden data as well. */
    cleanHidden: boolean;
}

export const DEFAULT_REDACT_OPTIONS: RedactOptions = { areas: {}, terms: [], patterns: [], matchCase: false, wholeWords: false, color: '#000000', cleanHidden: true };

const DPI = 200;

/** Letters differ in width, so a word counts as covered when a box comes close to it. */
const uncovered = (words: PlacedWord[], areas: RedactArea[], width: number, height: number): PlacedWord[] =>
    words.filter((word) => !areas.some((area) => {
        const near = (word.bottom - word.top) * 0.3;
        return word.right + near > area.x * width && word.left - near < (area.x + area.width) * width
            && word.bottom > area.y * height && word.top < (area.y + area.height) * height;
    }));

/** Form values live outside the page, so a covered field must leave the form too. */
const dropFieldsOf = (doc: PDFDocument, widgets: Set<string>) => {
    const form = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
    if (!form || widgets.size === 0) return;
    const clean = (list: PDFArray | undefined) => {
        if (!list) return;
        for (let index = list.size() - 1; index >= 0; index -= 1) {
            const ref = list.get(index);
            const field = doc.context.lookup(ref);
            if (!(field instanceof PDFDict)) continue;
            const kids = field.lookupMaybe(PDFName.of('Kids'), PDFArray);
            const before = kids?.size() ?? 0;
            clean(kids);
            if ((ref instanceof PDFRef && widgets.has(ref.tag)) || (before > 0 && kids!.size() === 0)) list.remove(index);
        }
    };
    clean(form.lookupMaybe(PDFName.of('Fields'), PDFArray));
    form.delete(PDFName.of('XFA'));
};

const removeHiddenData = (doc: PDFDocument) => {
    for (const key of ['Metadata', 'PieceInfo', 'StructTreeRoot', 'MarkInfo', 'OpenAction', 'AA', 'Outlines', 'Collection', 'AF', 'SpiderInfo']) doc.catalog.delete(PDFName.of(key));
    const names = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
    names?.delete(PDFName.of('EmbeddedFiles'));
    names?.delete(PDFName.of('JavaScript'));
    doc.context.trailerInfo.Info = undefined;
    for (const page of doc.getPages()) {
        for (const key of ['Metadata', 'PieceInfo', 'Thumb', 'AA', 'B']) page.node.delete(PDFName.of(key));
        const annotations = page.node.Annots();
        if (!annotations) continue;
        for (let index = annotations.size() - 1; index >= 0; index -= 1) {
            const kind = doc.context.lookupMaybe(annotations.get(index), PDFDict)?.get(PDFName.of('Subtype'));
            // Links and form fields stay; comments and attached files go.
            if (kind !== PDFName.of('Link') && kind !== PDFName.of('Widget')) annotations.remove(index);
        }
    }
};

export const run: Operation<RedactOptions> = async (files, options, context) => {
    const search: FindOptions = options;
    let covered = 0;
    let pagesChanged = 0;
    const result = await eachFile(files, context, 'Redacting', async (file, fileIndex, report) => {
        const bytes = await readBytes(file);
        const source = await openPdfjs(bytes);
        try {
            report(0.05, `Looking through ${file.name}`);
            const found = await findText(source, search);
            const areas: RedactArea[] = [...(options.areas[fileIndex] ?? []), ...found];
            if (areas.length === 0) throw new Error(`Nothing to redact was found in ${file.name}. Draw a box or change the search text.`);
            covered += areas.length;

            const doc = await loadUnprotectedPdf(bytes);
            const layouts = pageLayoutsOf(doc);
            const widgets = new Set<string>();
            const affected = [...new Set(areas.map((area) => area.page))].filter((page) => page >= 0 && page < source.numPages).sort((a, b) => a - b);
            pagesChanged += affected.length;
            for (let step = 0; step < affected.length; step += 1) {
                throwIfAborted(context.signal);
                report(0.1 + ((step / affected.length) * 0.75), `Blacking out page ${affected[step] + 1}`);
                const index = affected[step];
                const own = areas.filter((area) => area.page === index);
                const view = await source.getPage(index + 1);
                const page = doc.getPage(index);
                const layout = layouts[index];
                page.node.Annots()?.asArray().forEach((ref) => { if (ref instanceof PDFRef) widgets.add(ref.tag); });
                await replaceByPicture(doc, page, layout, view, uncovered(await wordsOnPage(view), own, layout.width, layout.height), {
                    dpi: DPI,
                    // The box goes into the pixels first: what was under it no longer exists anywhere.
                    paint: (pen, width, height) => {
                        pen.fillStyle = options.color;
                        for (const area of own) pen.fillRect(Math.floor(area.x * width) - 1, Math.floor(area.y * height) - 1, Math.ceil(area.width * width) + 2, Math.ceil(area.height * height) + 2);
                    },
                });
                // Crisp edges over the picture, in the same places.
                const { r, g, b } = hexToRgb(options.color);
                for (const area of own) {
                    const box = viewportRectToPdfDraw(layout, { x: area.x * layout.width, y: area.y * layout.height, width: area.width * layout.width, height: area.height * layout.height });
                    page.drawRectangle({ x: box.x, y: box.y, width: box.width, height: box.height, rotate: { type: 'degrees', angle: box.rotateDeg } as never, color: rgb(r, g, b) });
                }
            }
            dropFieldsOf(doc, widgets);
            // Alternative text and bookmarks can repeat what was covered.
            doc.catalog.delete(PDFName.of('StructTreeRoot'));
            doc.catalog.delete(PDFName.of('MarkInfo'));
            if (options.cleanHidden) removeHiddenData(doc);

            report(0.9, 'Removing leftovers');
            const saved = await doc.save({ updateFieldAppearances: false });
            // qpdf writes only what is still used, so the old page content is really gone.
            const { output } = await runQpdf(saved, ['--object-streams=generate', '--remove-unreferenced-resources=yes', 'input.pdf', 'output.pdf']);
            if (!output) throw new Error(`${file.name} could not be cleaned completely, so nothing was saved. Try Repair PDF first.`);

            const check = await openPdfjs(output);
            const left = await findText(check, search);
            await check.destroy();
            if (left.length > 0) throw new Error(`Some of the text could still be found on page ${left[0].page + 1}, so nothing was saved. Draw a box over it by hand.`);
            return pdfOutput(file.name, 'redacted', output);
        } finally {
            await source.destroy();
        }
    });
    return { ...result, facts: [{ label: 'Places covered', value: String(covered) }, { label: 'Pages changed', value: String(pagesChanged) }] };
};
