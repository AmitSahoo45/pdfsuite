import { PDFDocument } from 'pdf-lib';

import { encodeCanvas, get2d, releaseCanvas, type AnyCanvas } from '@/lib/canvas';
import { officeFont } from '@/lib/fontNames';
import { openPdfjs, renderPdfjsPage } from '@/lib/pdfjs';
import { blocksOf, joinRuns, readLayout, textOfRuns } from '@/lib/pdfLayout';
import { stripText } from '@/lib/stripText';
import { throwIfAborted } from '@/service/processing';
import type { TextRun } from '@/types/pdfLayout';
import type { Operation } from '@/types/operation';

import { baseNameOf, eachFile, pagesFromRange, readBytes } from './shared';

export interface PdfToPowerPointOptions {
    ranges: string;
    /** `editable`: real text over the artwork. `picture`: each page as one image, always exact. */
    mode: 'editable' | 'picture';
}

export const DEFAULT_PDF_TO_POWERPOINT_OPTIONS: PdfToPowerPointOptions = { ranges: '', mode: 'editable' };

const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const isBlank = (canvas: AnyCanvas): boolean => {
    const { data } = get2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
    for (let index = 0; index < data.length; index += 4) if (data[index] < 250 || data[index + 1] < 250 || data[index + 2] < 250) return false;
    return true;
};

const base64 = (bytes: Uint8Array): string => {
    let text = '';
    for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(text);
};

const pictureData = async (canvas: AnyCanvas): Promise<string> => {
    const png = await encodeCanvas(canvas, 'image/png');
    if (png.length < 700_000) return `image/png;base64,${base64(png)}`;
    return `image/jpeg;base64,${base64(await encodeCanvas(canvas, 'image/jpeg', 0.88))}`;
};

export const run: Operation<PdfToPowerPointOptions> = (files, options, context) =>
    eachFile(files, context, 'Reading', async (file, _index, report) => {
        const { default: PptxGen } = await import('pptxgenjs');
        const bytes = await readBytes(file);
        const doc = await openPdfjs(bytes);
        let artwork = doc;
        try {
            const chosen = pagesFromRange(options.ranges, doc.numPages);
            const pages = options.mode === 'editable' ? await readLayout(doc, chosen, (done) => {
                throwIfAborted(context.signal);
                report((done / chosen.length) * 0.4, `Reading page ${done + 1} of ${chosen.length}`);
            }) : [];

            if (options.mode === 'editable') {
                const bare = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
                for (const index of chosen) stripText(bare, bare.getPage(index));
                artwork = await openPdfjs(await bare.save({ updateFieldAppearances: false }));
            }

            const first = (await doc.getPage(chosen[0] + 1)).getViewport({ scale: 1 });
            // PowerPoint allows slides from 1 to 56 inches.
            const unit = Math.min(1, 55 / (Math.max(first.width, first.height) / 72)) / 72;
            const slideWidth = first.width * unit;
            const slideHeight = first.height * unit;
            const deck = new PptxGen();
            deck.defineLayout({ name: 'pdf', width: slideWidth, height: slideHeight });
            deck.layout = 'pdf';
            deck.title = baseNameOf(file.name);

            for (let index = 0; index < chosen.length; index += 1) {
                throwIfAborted(context.signal);
                report(0.4 + ((index / chosen.length) * 0.55), `Making slide ${index + 1} of ${chosen.length}`);
                const page = await artwork.getPage(chosen[index] + 1);
                const view = page.getViewport({ scale: 1 });
                const fit = Math.min(slideWidth / view.width, slideHeight / view.height);
                const offsetX = (slideWidth - (view.width * fit)) / 2;
                const offsetY = (slideHeight - (view.height * fit)) / 2;
                const slide = deck.addSlide();
                const { canvas } = await renderPdfjsPage(page, { scale: 150 / 72 });
                if (!isBlank(canvas)) slide.addImage({ data: await pictureData(canvas), x: offsetX, y: offsetY, w: view.width * fit, h: view.height * fit });
                releaseCanvas(canvas);
                page.cleanup();
                if (options.mode === 'picture') continue;

                const content = pages[index];
                const points = fit * 72;
                const pieces = (runs: TextRun[]) => joinRuns(runs).map(({ text, run: item }) => ({
                    text,
                    options: {
                        fontSize: Math.max(1, Math.round(item.style.size * points * 10) / 10), fontFace: officeFont(item.style.font, item.style.mono),
                        bold: item.style.bold, italic: item.style.italic, color: item.style.color.slice(1),
                    },
                }));
                const place = (runs: TextRun[], align: 'left' | 'center' | 'right' | 'justify', lines: number) => {
                    if (runs.length === 0) return;
                    const left = Math.min(...runs.map((item) => item.left));
                    const right = Math.max(...runs.map((item) => item.right));
                    const top = Math.min(...runs.map((item) => item.top));
                    const bottom = Math.max(...runs.map((item) => item.bottom));
                    // Another font may be a little wider; the box gets room on the open side.
                    const room = lines > 1 ? Math.max(4, (right - left) * 0.03) : Math.max(8, (right - left) * 0.12);
                    const x = align === 'right' ? left - room : align === 'center' ? left - (room / 2) : left;
                    const heights = [...new Set(runs.map((item) => Math.round(item.baseline)))];
                    const pitch = heights.length > 1 ? (heights[heights.length - 1] - heights[0]) / (heights.length - 1) : 0;
                    slide.addText(pieces(runs), {
                        x: offsetX + (x * fit), y: offsetY + (top * fit), w: (right - left + room) * fit, h: Math.max(0.05, (bottom - top) * fit),
                        margin: 0, align, valign: 'top', wrap: lines > 1, fit: 'none', lineSpacing: pitch > 0 ? pitch * points : undefined,
                        rtlMode: /[\u0590-\u08ff]/.test(textOfRuns(runs)) || undefined,
                    });
                };
                for (const block of [...content.header, ...blocksOf(content), ...content.footer]) {
                    if (block.kind === 'paragraph') place(block.runs, block.align, new Set(block.lines.map((line) => Math.round(line.baseline))).size);
                    if (block.kind === 'table') for (const cell of block.rows.flat()) if (cell) place(cell.runs, cell.align, new Set(cell.runs.map((item) => Math.round(item.baseline))).size);
                }
                for (const item of content.rotated) {
                    // The box is laid out flat around the middle of the text, then turned.
                    const length = Math.hypot(item.right - item.left - item.style.size, item.bottom - item.top - item.style.size) + 8;
                    const height = item.style.size * 1.3;
                    slide.addText(item.text, {
                        x: offsetX + ((((item.left + item.right) / 2) - (length / 2)) * fit), y: offsetY + ((((item.top + item.bottom) / 2) - (height / 2)) * fit),
                        w: length * fit, h: height * fit, margin: 0, align: 'center', valign: 'middle', wrap: false,
                        fontSize: Math.max(1, item.style.size * points), fontFace: officeFont(item.style.font), color: item.style.color.slice(1), rotate: (Math.round(item.angle ?? 0) + 360) % 360,
                    });
                }
            }
            const output = await deck.write({ outputType: 'uint8array', compression: true }) as Uint8Array;
            return { filename: `${baseNameOf(file.name)}.pptx`, mimeType: PPTX_MIME, bytes: output };
        } finally {
            if (artwork !== doc) await artwork.destroy();
            await doc.destroy();
        }
    });
