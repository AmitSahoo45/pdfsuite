import { PDFDocument, degrees } from 'pdf-lib';

import { SIGNATURE_WARNING } from '@/lib/digitalSignature';
import { openPages } from '@/lib/pageCopies';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { savePdf } from '@/lib/savePdf';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { pageRotation, pdfOutput, readBytes, visibleBox } from './shared';
import { type OrganizeOptions } from './options';

export { type OrganizePage, type OrganizeOptions } from './options';

export const run: Operation<OrganizeOptions> = async (files, { pages }, { signal, onProgress }) => {
    if (pages.length === 0) throw new Error('Keep at least one page.');
    const sources = await Promise.all(files.map(async (file) => openPages(await loadUnprotectedPdf(await readBytes(file)))));

    const used = [...new Set(pages.map(({ file }) => file))].filter((file) => file !== null);
    // Pages of a single file keep its bookmarks, title and form. Those of several files cannot be combined.
    const single = used.length === 1;
    const target = await PDFDocument.create();
    const warnings: string[] = [];
    const copies = new Map(used.map((file) => {
        const indices = pages.filter((entry) => entry.file === file).map(({ page }) => page);
        if (sources[file].signed) warnings.push(`${files[file].name}: ${SIGNATURE_WARNING}`);
        const loss = single ? '' : sources[file].lossOf(indices);
        if (loss) warnings.push(`${files[file].name}: ${loss} To keep them, organize this file on its own.`);
        if (single && sources[file].repeatsFields(indices)) {
            warnings.push(`${files[file].name}: The form fields on a copied page can only be filled in on its first copy. To show the same text on every copy, fill in the form first.`);
        }
        return [file, sources[file].copyTo(target, indices, single)];
    }));
    let size: [number, number] = [595.28, 841.89];
    for (let index = 0; index < pages.length; index += 1) {
        throwIfAborted(signal);
        onProgress({ label: `Placing page ${index + 1} of ${pages.length}`, fraction: index / pages.length });
        const entry = pages[index];
        if (entry.file === null) {
            target.addPage(size);
            continue;
        }
        // One copy per use: adding the same page object twice would make both turn together.
        const copy = copies.get(entry.file)!.shift()!;
        copy.setRotation(degrees((pageRotation(copy) + entry.rotation + 360) % 360));
        target.addPage(copy);
        const box = visibleBox(copy);
        size = pageRotation(copy) % 180 ? [box.height, box.width] : [box.width, box.height];
    }

    return {
        outputs: [pdfOutput(files[0].name, 'organized', await savePdf(target))],
        warnings,
        facts: [{ label: 'Pages', value: String(pages.length) }],
    };
};
