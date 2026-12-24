import type { PDFDocument } from 'pdf-lib';

import { encodeCanvas, releaseCanvas } from '@/lib/canvas';
import { ENGINES, assetBase, runsInNode } from '@/lib/engineAssets';
import { addInvisibleWords, type PlacedWord } from '@/lib/invisibleText';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { openPdfjs, renderPdfjsPage } from '@/lib/pdfjs';
import { savePdf } from '@/lib/savePdf';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { baseNameOf, eachFile, pageLayoutsOf, pagesFromRange, pdfOutput, readBytes } from './shared';
import { OCR_LANGUAGES, type OcrLanguage, type OcrOptions } from './options';

export { OCR_LANGUAGES, DEFAULT_OCR_OPTIONS, type OcrLanguage, type OcrOptions } from './options';

export interface RecognizedPage {
    words: PlacedWord[];
    text: string;
    confidence: number;
}

type TesseractWorker = import('tesseract.js').Worker;

const startWorker = async (languages: OcrLanguage[]): Promise<TesseractWorker> => {
    const { createWorker } = await import('tesseract.js');
    return createWorker(languages, 1, {
        ...(runsInNode ? {} : { workerPath: assetBase(`${ENGINES.tesseract}/worker.min.js`), corePath: assetBase(`${ENGINES.tesseract}/core/`), workerBlobURL: false }),
        langPath: assetBase(`${ENGINES.tesseract}/lang`),
        // The browser keeps the packed file already; Tesseract would add an unpacked copy.
        cacheMethod: 'none',
        gzip: true,
    });
};

const languageNames = (languages: OcrLanguage[]) => languages.map((code) => OCR_LANGUAGES[code]).join(' and ');

export const run: Operation<OcrOptions> = async (files, options, context) => {
    if (options.languages.length === 0) throw new Error('Choose the language of the document first.');
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    const workers: Promise<TesseractWorker>[] = [];
    let confidence = 0;
    let read = 0;
    let skipped = 0;

    try {
        const result = await eachFile(files, context, 'Reading', async (file, _index, report) => {
            const bytes = await readBytes(file);
            const source = await openPdfjs(bytes);
            try {
                const chosen = pagesFromRange(options.ranges, source.numPages);
                const texts = new Map<number, string>();
                const todo: number[] = [];
                for (const index of chosen) {
                    const content = await (await source.getPage(index + 1)).getTextContent();
                    const text = content.items.map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ''}` : '')).join('');
                    if (!options.redo && text.replace(/\s/g, '').length > 20) texts.set(index, text);
                    else todo.push(index);
                }
                skipped += texts.size;

                const pages = new Map<number, RecognizedPage>();
                const wanted = Math.max(1, Math.min(todo.length, cores >= 8 ? 3 : cores >= 4 ? 2 : 1));
                if (todo.length > 0 && workers.length === 0) report(0, `Getting ready to read ${languageNames(options.languages)}`);

                let next = 0;
                let done = 0;
                await Promise.all(Array.from({ length: wanted }, async (_, lane) => {
                    // One at a time, so that the files are fetched once. The first starts to read while the next gets ready.
                    if (lane > 0) await workers[lane - 1];
                    while (next < todo.length) {
                        workers[lane] ??= startWorker(options.languages);
                        const worker = await workers[lane];
                        // The other lanes may have read the last page by now.
                        if (next >= todo.length) break;
                        throwIfAborted(context.signal);
                        const index = todo[next];
                        next += 1;
                        const page = await source.getPage(index + 1);
                        const { canvas, scale: shown } = await renderPdfjsPage(page, { scale: 300 / 72 });
                        const scale = shown * page.userUnit;
                        const image = await encodeCanvas(canvas, 'image/png');
                        releaseCanvas(canvas);
                        const { data } = await worker.recognize(runsInNode ? Buffer.from(image) as never : new Blob([image as BlobPart], { type: 'image/png' }), {}, { blocks: true, text: true });
                        const words = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.words.map((word) => ({
                            text: word.text, left: word.bbox.x0 / scale, right: word.bbox.x1 / scale,
                            // One height for the whole line keeps selection even.
                            top: line.bbox.y0 / scale, bottom: line.bbox.y1 / scale,
                        }))))).filter((word) => word.text.trim() && word.right > word.left);
                        pages.set(index, { words, text: data.text, confidence: data.confidence });
                        if (words.length > 0) {
                            confidence += data.confidence;
                            read += 1;
                        }
                        done += 1;
                        report(done / todo.length, `Read page ${done} of ${todo.length}`);
                    }
                }));

                if (options.output === 'text') {
                    const all = chosen.map((index) => (texts.get(index) ?? pages.get(index)?.text ?? '').trim());
                    return { filename: `${baseNameOf(file.name)}.txt`, mimeType: 'text/plain', bytes: new TextEncoder().encode(`${all.join('\n\n')}\n`) };
                }
                const doc: PDFDocument = await loadUnprotectedPdf(bytes);
                const layouts = pageLayoutsOf(doc);
                for (const [index, { words }] of pages) addInvisibleWords(doc, doc.getPage(index), layouts[index], words);
                return pdfOutput(file.name, 'searchable', await savePdf(doc, { updateFieldAppearances: false }));
            } finally {
                await source.destroy();
            }
        });

        const average = read > 0 ? Math.round(confidence / read) : 0;
        return {
            ...result,
            warnings: [
                ...result.warnings,
                ...(skipped > 0 ? [`${skipped === 1 ? '1 page' : `${skipped} pages`} already had text and stayed as they were.`] : []),
                ...(read > 0 && average < 65 ? ['The scan was hard to read, so expect mistakes. Check that the right language is chosen.'] : []),
            ],
            facts: [{ label: 'Pages read', value: String(read) }, ...(read > 0 ? [{ label: 'Reading certainty', value: `${average}%` }] : [])],
        };
    } finally {
        // One that is still getting ready ends as soon as it is.
        await Promise.all(workers.map((worker) => worker.then((ready) => ready.terminate(), () => { })));
    }
};
