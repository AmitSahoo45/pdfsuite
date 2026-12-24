import { PDFDocument, PDFHexString, PDFName, PDFNumber, type PDFRef } from 'pdf-lib';

import { savePdf } from '@/lib/savePdf';
import { mergePdfFiles } from '@/service/pdfMergeService';
import type { Operation } from '@/types/operation';

import { PDF_MIME, baseNameOf } from './shared';
import { type MergeOptions } from './options';

export { DEFAULT_MERGE_OPTIONS, type MergeOptions } from './options';

const addBookmarks = async (bytes: Uint8Array, sections: { title: string; page: number }[]): Promise<Uint8Array> => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const { context } = doc;
    const pages = doc.getPages();
    const outlines = context.nextRef();
    const refs: PDFRef[] = sections.map(() => context.nextRef());
    sections.forEach(({ title, page }, index) => {
        const item = context.obj({});
        item.set(PDFName.of('Title'), PDFHexString.fromText(title));
        item.set(PDFName.of('Parent'), outlines);
        item.set(PDFName.of('Dest'), context.obj([pages[page].ref, 'Fit']));
        if (index > 0) item.set(PDFName.of('Prev'), refs[index - 1]);
        if (index < refs.length - 1) item.set(PDFName.of('Next'), refs[index + 1]);
        context.assign(refs[index], item);
    });
    const root = context.obj({ Type: 'Outlines' });
    root.set(PDFName.of('First'), refs[0]);
    root.set(PDFName.of('Last'), refs[refs.length - 1]);
    root.set(PDFName.of('Count'), PDFNumber.of(refs.length));
    context.assign(outlines, root);
    doc.catalog.set(PDFName.of('Outlines'), outlines);
    return savePdf(doc);
};

export const run: Operation<MergeOptions> = async (files, options, { signal, onProgress }) => {
    const result = await mergePdfFiles({
        files: files.map((file) => ({ name: file.name, file: file.blob as File, rotation: file.rotation ?? 0 })),
        signal,
        onProgress: ({ completed, total, currentFileName }) =>
            onProgress({ label: `Adding ${currentFileName}`, fraction: completed / total }),
    });

    let { bytes } = result;
    const joined = files.map((file, index) => ({ title: baseNameOf(file.name), count: result.pageCounts[index] })).filter(({ count }) => count > 0);
    if (options.bookmarks && joined.length > 1) {
        let page = 0;
        const sections = joined.map(({ title, count }) => {
            const section = { title, page };
            page += count;
            return section;
        });
        bytes = await addBookmarks(bytes, sections);
    }

    return {
        outputs: [{ filename: options.filename || `${baseNameOf(files[0].name)}-merged.pdf`, mimeType: PDF_MIME, bytes }],
        warnings: result.warnings.map((warning) => `${warning.fileName}: ${warning.message}`),
        facts: [{ label: 'Files joined', value: String(joined.length) }],
    };
};
