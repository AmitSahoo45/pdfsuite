import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFString, rgb, type PDFDocument, type PDFObject } from 'pdf-lib';

import { viewportRectToPdfDraw } from '@/lib/editCoords';
import { hexToRgb } from '@/lib/editOverlayUtils';
import { findText, searchFor, type FindOptions } from '@/lib/findText';
import type { PlacedWord } from '@/lib/invisibleText';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { openPdfjs } from '@/lib/pdfjs';
import { replaceByPicture, wordsOnPage } from '@/lib/pictureText';
import { runQpdf } from '@/lib/qpdf';
import { savePdf } from '@/lib/savePdf';
import { throwIfAborted } from '@/service/processing';
import type { PageLayout } from '@/types/editOverlay';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pdfOutput, readBytes } from './shared';
import { type RedactArea, type RedactOptions } from './options';

export { DEFAULT_REDACT_OPTIONS, type RedactArea, type RedactOptions } from './options';

const DPI = 200;

/** The numbers of a list, as they are written. */
const textOfNumbers = (doc: PDFDocument, value: PDFObject | undefined): string[] => {
    const list = doc.context.lookup(value);
    return list instanceof PDFArray ? list.asArray().map(String) : [];
};

/** Whether a box reaches into the room of a word by more than `least`. */
const touches = (word: PlacedWord, area: RedactArea, { width, height }: PageLayout, least = 0): boolean =>
    word.right - least > area.x * width && word.left + least < (area.x + area.width) * width
    && word.bottom - least > area.y * height && word.top + least < (area.y + area.height) * height;

const textsIn = (doc: PDFDocument, value: PDFObject | undefined): string[] => {
    const found = doc.context.lookup(value);
    if (found instanceof PDFArray) return found.asArray().flatMap((item) => textsIn(doc, item));
    return found instanceof PDFString || found instanceof PDFHexString ? [found.decodeText()] : [];
};

type Holds = (text: string) => boolean;

/** Fields and links stay when hidden data goes. All others are comments, drawings on the page and attached files. */
const isComment = (note: PDFDict): boolean => ![PDFName.of('Link'), PDFName.of('Widget')].some((kind) => note.get(PDFName.of('Subtype')) === kind);

/** Takes out comments whose author or text was searched for. Returns their references and how many there were. */
const removeComments = (doc: PDFDocument, holds: Holds): { refs: Set<string>; count: number } => {
    const gone = new Set<PDFDict>();
    const refs = new Set<string>();
    let count = 0;
    const take = (wanted: (note: PDFDict) => boolean) => {
        for (const page of doc.getPages()) {
            const notes = page.node.Annots();
            for (let index = (notes?.size() ?? 0) - 1; index >= 0; index -= 1) {
                const ref = notes!.get(index);
                const note = doc.context.lookup(ref);
                if (!(note instanceof PDFDict) || !isComment(note) || !(gone.has(note) || wanted(note))) continue;
                notes!.remove(index);
                if (!gone.has(note) && note.get(PDFName.of('Subtype')) !== PDFName.of('Popup')) count += 1;
                gone.add(note);
                if (ref instanceof PDFRef) refs.add(ref.tag);
            }
        }
    };
    take((note) => ['T', 'Contents', 'RC', 'Subj'].some((key) => textsIn(doc, note.get(PDFName.of(key))).some(holds)));
    // The window of a comment is a part of its own.
    take((note) => gone.has(doc.context.lookup(note.get(PDFName.of('Parent'))) as PDFDict));
    return { refs, count };
};

/**
 * Form values live outside the page, so a covered field must leave the form too. So must a field that holds a searched
 * text without being on any page. Returns the fields that had a signature.
 */
const cleanForm = (doc: PDFDocument, covered: Set<string>, holds: Holds): Set<PDFObject> => {
    const signed = new Set<PDFObject>();
    const form = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
    if (!form) return signed;
    const clean = (list: PDFArray | undefined) => {
        if (!list) return;
        for (let index = list.size() - 1; index >= 0; index -= 1) {
            const ref = list.get(index);
            const field = doc.context.lookup(ref);
            if (!(field instanceof PDFDict)) continue;
            // A signature carries the name and the certificate of the signer, and does not fit the changed file.
            if (doc.context.lookup(field.get(PDFName.of('V'))) instanceof PDFDict) {
                field.delete(PDFName.of('V'));
                signed.add(field);
            }
            const kids = field.lookupMaybe(PDFName.of('Kids'), PDFArray);
            const before = kids?.size() ?? 0;
            clean(kids);
            const found = ['V', 'DV', 'RV', 'Opt'].some((key) => textsIn(doc, field.get(PDFName.of(key))).some(holds));
            if (!found && !(ref instanceof PDFRef && covered.has(ref.tag)) && !(before > 0 && kids!.size() === 0)) continue;
            list.remove(index);
            if (ref instanceof PDFRef) covered.add(ref.tag);
        }
    };
    clean(form.lookupMaybe(PDFName.of('Fields'), PDFArray));
    clean(form.lookupMaybe(PDFName.of('CO'), PDFArray));
    // It lists the same values again.
    form.delete(PDFName.of('XFA'));
    if (signed.size > 0) for (const [dict, key] of [[form, 'SigFlags'], [doc.catalog, 'Perms'], [doc.catalog, 'DSS']] as const) dict.delete(PDFName.of(key));
    return signed;
};

/** Buttons and comments elsewhere can still point at what was removed, so nothing may be left in it. */
const empty = (doc: PDFDocument, refs: Set<string>) => {
    for (const [ref, object] of doc.context.enumerateIndirectObjects())
        if (refs.has(ref.tag) && object instanceof PDFDict) for (const key of object.keys()) object.delete(key);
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
            const note = doc.context.lookup(annotations.get(index));
            if (!(note instanceof PDFDict) || isComment(note)) annotations.remove(index);
        }
    }
};

export const run: Operation<RedactOptions> = async (files, options, context) => {
    const search: FindOptions = options;
    const searchIn = searchFor(search);
    const holds: Holds = (text) => searchIn(text).length > 0;
    let covered = 0;
    let pagesChanged = 0;
    let commentsRemoved = 0;
    const result = await eachFile(files, context, 'Redacting', async (file, fileIndex, report, warn) => {
        const bytes = await readBytes(file);
        const source = await openPdfjs(bytes);
        const reader = await openPdfjs(bytes, undefined, true);
        try {
            report(0.05, `Looking through ${file.name}`);
            const found = await findText(reader, search);
            const areas: RedactArea[] = [...(options.areas[fileIndex] ?? []), ...found.filter(({ comment }) => !comment)];
            const doc = await loadUnprotectedPdf(bytes);
            const comments = removeComments(doc, holds);
            commentsRemoved += comments.count;
            if (areas.length + comments.count === 0) throw new Error(`Nothing to redact was found in ${file.name}. Draw a box or change the search text.`);
            covered += areas.length;

            const layouts = pageLayoutsOf(doc);
            const affected = [...new Set(areas.map((area) => area.page))].filter((page) => page >= 0 && page < source.numPages).sort((a, b) => a - b);
            const notesOn = (page: number) => (doc.getPage(page).node.Annots()?.asArray() ?? []);
            const untouched = doc.getPageIndices().filter((page) => !affected.includes(page));
            // Copied pages can share their fields and links. Those stay as long as a page without a box shows them.
            const elsewhere = new Set(untouched.flatMap(notesOn));
            const removed = new Set(comments.refs);
            pagesChanged += affected.length;
            for (let step = 0; step < affected.length; step += 1) {
                throwIfAborted(context.signal);
                report(0.1 + ((step / affected.length) * 0.75), `Blacking out page ${affected[step] + 1}`);
                const index = affected[step];
                const own = areas.filter((area) => area.page === index);
                const view = await source.getPage(index + 1);
                const page = doc.getPage(index);
                const layout = layouts[index];
                notesOn(index).forEach((ref) => { if (ref instanceof PDFRef && !elsewhere.has(ref)) removed.add(ref.tag); });
                const words = (await wordsOnPage(await reader.getPage(index + 1))).filter((word) => !own.some((area) => touches(word, area, layout)));
                await replaceByPicture(doc, page, layout, view, words, {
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
            const signed = cleanForm(doc, removed, holds);
            const pictured = untouched.filter((page) => notesOn(page).some((ref) => {
                const note = doc.context.lookup(ref);
                if (!(note instanceof PDFDict) || !note.has(PDFName.of('AP')) || !(signed.has(note) || signed.has(doc.context.lookup(note.get(PDFName.of('Parent')))!))) return false;
                // Without a size it is not seen.
                const sides = textOfNumbers(doc, note.get(PDFName.of('Rect')));
                return sides[0] !== sides[2] && sides[1] !== sides[3];
            }));
            empty(doc, removed);
            // Alternative text and bookmarks can repeat what was covered.
            doc.catalog.delete(PDFName.of('StructTreeRoot'));
            doc.catalog.delete(PDFName.of('MarkInfo'));
            if (options.cleanHidden) removeHiddenData(doc);

            report(0.9, 'Removing leftovers');
            const saved = await savePdf(doc, { updateFieldAppearances: false });
            // qpdf writes only what is still used, so the old page content is really gone.
            const { output } = await runQpdf(saved, ['--object-streams=generate', '--remove-unreferenced-resources=yes', 'input.pdf', 'output.pdf']);
            if (!output) throw new Error(`${file.name} could not be cleaned completely, so nothing was saved. Try Repair PDF first.`);

            const check = await openPdfjs(output, undefined, true);
            try {
                const left = await findText(check, search);
                if (left.length > 0) throw new Error(`Some of the text could still be found on page ${left[0].page + 1}, so nothing was saved. Draw a box over it by hand.`);
                for (const index of affected) {
                    const words = await wordsOnPage(await check.getPage(index + 1));
                    // Positions are written with three decimals.
                    if (words.some((word) => areas.some((area) => area.page === index && touches(word, area, layouts[index], 0.1))))
                        throw new Error(`Text under a box on page ${index + 1} could not be removed, so nothing was saved. Cover the whole page instead.`);
                }
            } finally {
                await check.destroy();
            }
            if (signed.size > 0) {
                const where = `page${pictured.length > 1 ? 's' : ''} ${pictured.map((page) => page + 1).join(', ')}`;
                warn(`The digital signature was removed, because it no longer fits the changed file.${pictured.length > 0 ? ` Its picture is still on ${where}. Draw a box over it if it has to go too.` : ''}`);
            }
            return pdfOutput(file.name, 'redacted', output);
        } finally {
            await Promise.all([source.destroy(), reader.destroy()]);
        }
    });
    return {
        ...result,
        facts: [
            ...(covered > 0 ? [{ label: 'Places covered', value: String(covered) }, { label: 'Pages changed', value: String(pagesChanged) }] : []),
            ...(commentsRemoved > 0 ? [{ label: 'Comments removed', value: String(commentsRemoved) }] : []),
        ],
    };
};
