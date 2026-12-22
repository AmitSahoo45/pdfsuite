import { PDFDocument, degrees } from 'pdf-lib';

import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { pageRotation, pdfOutput, readBytes, visibleBox } from './shared';

export interface OrganizePage {
    /** Index of the source file, or null for an empty page. */
    file: number | null;
    page: number;
    /** Degrees added to the page's own rotation. */
    rotation: number;
}

export interface OrganizeOptions {
    pages: OrganizePage[];
}

export const run: Operation<OrganizeOptions> = async (files, { pages }, { signal, onProgress }) => {
    if (pages.length === 0) throw new Error('Keep at least one page.');
    const sources = await Promise.all(files.map(async (file) => loadUnprotectedPdf(await readBytes(file))));

    // Starting from the first file keeps its bookmarks, title and form when nothing else is added.
    const target = await PDFDocument.create();
    let size: [number, number] = [595.28, 841.89];
    for (let index = 0; index < pages.length; index += 1) {
        throwIfAborted(signal);
        onProgress({ label: `Placing page ${index + 1} of ${pages.length}`, fraction: index / pages.length });
        const entry = pages[index];
        if (entry.file === null) {
            target.addPage(size);
            continue;
        }
        const source = sources[entry.file];
        // One copy per use: adding the same page object twice would make both turn together.
        const [copy] = await target.copyPages(source, [entry.page]);
        copy.setRotation(degrees((pageRotation(copy) + entry.rotation + 360) % 360));
        target.addPage(copy);
        const box = visibleBox(copy);
        size = pageRotation(copy) % 180 ? [box.height, box.width] : [box.width, box.height];
    }

    return {
        outputs: [pdfOutput(files[0].name, 'organized', await target.save())],
        facts: [{ label: 'Pages', value: String(pages.length) }],
    };
};
