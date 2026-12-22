import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { flattenEditedPdf } from '@/service/pdfEditService';
import type { EditImageBytes, OverlayObject } from '@/types/editOverlay';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pdfOutput, readBytes } from './shared';

export interface EditOptions {
    overlays: OverlayObject[];
    images: Record<string, EditImageBytes>;
}

export const DEFAULT_EDIT_OPTIONS: EditOptions = { overlays: [], images: {} };

export const applyOverlays = (suffix: string): Operation<EditOptions> => (files, { overlays, images }, context) =>
    eachFile(files, context, 'Saving', async (file, _index, report) => {
        if (overlays.length === 0) throw new Error(suffix === 'signed' ? 'Place a signature on a page first.' : 'Nothing was changed yet.');
        const sourceBytes = await readBytes(file);
        const { bytes } = await flattenEditedPdf({
            sourceBytes, overlays, images, pageLayouts: pageLayoutsOf(await loadUnprotectedPdf(sourceBytes)), originalFilename: file.name,
            signal: context.signal, onProgress: ({ completed, total }) => report(completed / total),
        });
        return pdfOutput(file.name, suffix, bytes);
    });

export const run = applyOverlays('edited');
