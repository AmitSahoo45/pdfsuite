import { PDFDocument } from 'pdf-lib';

import { encodeCanvas, releaseCanvas } from '@/lib/canvas';
import { openPdfjs, renderPdfjsPage, type PdfjsDocument } from '@/lib/pdfjs';
import { runQpdf } from '@/lib/qpdf';
import { rebuildFromObjects } from '@/lib/rebuildPdf';
import { savePdf } from '@/lib/savePdf';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { eachFile, pdfOutput, readBytes } from './shared';
import { type RepairOptions } from './options';

export { type RepairOptions } from './options';

export interface RepairReport {
    name: string;
    pages: number;
    /** Pages without anything on them after the rebuild. */
    emptyPages: number[];
    method: 'rebuilt' | 'pictures';
    problems: string[];
}

const findHeader = (bytes: Uint8Array): number => {
    const limit = Math.min(bytes.length - 5, 100_000);
    for (let index = 0; index < limit; index += 1) {
        if (bytes[index] === 0x25 && bytes[index + 1] === 0x50 && bytes[index + 2] === 0x44 && bytes[index + 3] === 0x46) return index;
    }
    return -1;
};

/** Mail systems put bytes before the header, and cut-off downloads lose the end. */
const straighten = (bytes: Uint8Array): Uint8Array => {
    const header = findHeader(bytes);
    if (header > 0) return bytes.slice(header);
    if (header === 0) return bytes;
    const fixed = new Uint8Array(bytes.length + 9);
    fixed.set(new TextEncoder().encode('%PDF-1.7\n'));
    fixed.set(bytes, 9);
    return fixed;
};

const inspect = async (bytes: Uint8Array): Promise<{ doc: PdfjsDocument; emptyPages: number[] }> => {
    const doc = await openPdfjs(bytes);
    if (doc.numPages < 1) throw new Error('No pages');
    const emptyPages: number[] = [];
    for (let number = 1; number <= doc.numPages; number += 1) {
        try {
            const page = await doc.getPage(number);
            const operators = await page.getOperatorList();
            if (operators.fnArray.length === 0) emptyPages.push(number);
            page.cleanup();
        } catch {
            emptyPages.push(number);
        }
    }
    return { doc, emptyPages };
};

/** Last resort: when the structure cannot be rebuilt but pages can still be drawn, keep pictures of them. */
const redrawAsPictures = async (doc: PdfjsDocument, signal: AbortSignal | undefined, report: (fraction: number) => void): Promise<Uint8Array> => {
    const target = await PDFDocument.create();
    for (let number = 1; number <= doc.numPages; number += 1) {
        throwIfAborted(signal);
        report(number / doc.numPages);
        const page = await doc.getPage(number).catch(() => null);
        if (!page) continue;
        const size = page.getViewport({ scale: 1 });
        const { canvas } = await renderPdfjsPage(page, { scale: 150 / 72 });
        const image = await target.embedJpg(await encodeCanvas(canvas, 'image/jpeg', 0.85));
        releaseCanvas(canvas);
        target.addPage([size.width, size.height]).drawImage(image, { x: 0, y: 0, width: size.width, height: size.height });
    }
    if (target.getPageCount() === 0) throw new Error('No page could be recovered from this file.');
    return savePdf(target);
};

export const run: Operation<RepairOptions> = async (files, _options, context) => {
    const reports: RepairReport[] = [];
    const result = await eachFile(files, context, 'Repairing', async (file, _index, report) => {
        const bytes = straighten(await readBytes(file));
        const { output, messages } = await runQpdf(bytes, ['--object-streams=generate', 'input.pdf', 'output.pdf']);
        const problems = messages.map((line) => line.replace(/^WARNING: |\/?input\.pdf:? ?/g, '').trim()).filter(Boolean);
        report(0.4);

        for (const attempt of [async () => output, () => rebuildFromObjects(bytes)]) {
            const rebuilt = await attempt().catch(() => null);
            const seen = rebuilt && await inspect(rebuilt).catch(() => null);
            if (!rebuilt || !seen) continue;
            reports.push({ name: file.name, pages: seen.doc.numPages, emptyPages: seen.emptyPages, method: 'rebuilt', problems });
            await seen.doc.destroy();
            return pdfOutput(file.name, 'repaired', rebuilt);
        }

        // pdf.js has its own recovery and sometimes finds pages where qpdf gives up.
        const recovered = await inspect(bytes).catch(() => null);
        if (!recovered) throw new Error(`${file.name} is too damaged: no pages were found in it.`);
        const pictures = await redrawAsPictures(recovered.doc, context.signal, (fraction) => report(0.4 + (fraction * 0.6)));
        reports.push({ name: file.name, pages: recovered.doc.numPages, emptyPages: recovered.emptyPages, method: 'pictures', problems });
        await recovered.doc.destroy();
        return pdfOutput(file.name, 'repaired', pictures);
    });

    const warnings = [...result.warnings];
    for (const { name, emptyPages, method } of reports) {
        if (method === 'pictures') warnings.push(`${name}: the structure was beyond repair, so its pages were saved as pictures. Run OCR to select text again.`);
        if (emptyPages.length > 0) warnings.push(`${name}: nothing could be recovered on page ${emptyPages.join(', ')}.`);
    }
    return {
        ...result,
        warnings,
        facts: [{ label: 'Pages recovered', value: String(reports.reduce((sum, item) => sum + item.pages - item.emptyPages.length, 0)) }],
        details: reports,
    };
};
