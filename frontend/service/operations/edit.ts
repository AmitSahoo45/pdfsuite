import { SIGNATURE_WARNING, hasDigitalSignature } from '@/lib/digitalSignature';
import { pdfToViewport } from '@/lib/editCoords';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { stripText } from '@/lib/stripText';
import { savePdf } from '@/lib/savePdf';
import { flattenEditedPdf } from '@/service/pdfEditService';
import type { EditImageBytes, OverlayObject } from '@/types/editOverlay';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pdfOutput, readBytes } from './shared';
import { type EditOptions } from './options';

export { DEFAULT_EDIT_OPTIONS, type EditOptions } from './options';

export const applyOverlays = (suffix: string): Operation<EditOptions> => (files, { overlays, images, removed = [] }, context) =>
    eachFile(files, context, 'Saving', async (file, _index, report, warn) => {
        if (overlays.length + removed.length === 0) throw new Error(suffix === 'signed' ? 'Place a signature on a page first.' : 'Nothing was changed yet.');
        const doc = await loadUnprotectedPdf(await readBytes(file));
        const pageLayouts = pageLayoutsOf(doc);
        for (const page of new Set(removed.map((line) => line.page))) {
            const lines = removed.filter((line) => line.page === page);
            // A piece of text goes when it starts on one of these lines.
            stripText(doc, doc.getPage(page), (pdfX, pdfY) => {
                const { x, y } = pdfToViewport(pageLayouts[page], pdfX, pdfY);
                return !lines.some((line) => x >= line.x - 1 && x <= line.x + line.width + 1 && y >= line.y && y <= line.y + line.height);
            });
        }
        const sourceBytes = removed.length > 0 ? await savePdf(doc, { updateFieldAppearances: false }) : await readBytes(file);
        const { bytes } = await flattenEditedPdf({
            sourceBytes, overlays, images, pageLayouts, originalFilename: file.name,
            signal: context.signal, onProgress: ({ completed, total }) => report(completed / total),
        });
        if (hasDigitalSignature(doc)) warn(SIGNATURE_WARNING);
        return pdfOutput(file.name, suffix, bytes);
    });

export const run = applyOverlays('edited');
