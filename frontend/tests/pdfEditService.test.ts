import fs from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { flattenEditedPdf } from '@/service/pdfEditService';
import { ProcessingAbortError } from '@/service/processing';
import type { OverlayObject, PageLayout } from '@/types/editOverlay';

const loadTestFonts = async () => {
    const root = process.cwd();
    const [regular, bold] = await Promise.all([
        fs.readFile(path.join(root, 'public', 'fonts', 'NotoSans-Regular.ttf')),
        fs.readFile(path.join(root, 'public', 'fonts', 'NotoSans-Bold.ttf')),
    ]);
    return {
        regular: new Uint8Array(regular),
        bold: new Uint8Array(bold),
    };
};

const letterLayout = (pageIndex = 0): PageLayout => ({
    pageIndex,
    width: 612,
    height: 792,
    rotation: 0,
    viewBox: [0, 0, 612, 792],
    userUnit: 1,
});

const createSourcePdf = async (pages = 1): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++)
        doc.addPage([612, 792]);
    return doc.save();
};

describe('pdfEditService', () => {
    it('flattens text, rect, and ink overlays into a valid PDF', async () => {
        const sourceBytes = await createSourcePdf(1);
        const fonts = await loadTestFonts();
        const overlays: OverlayObject[] = [
            {
                id: 'text-1',
                kind: 'text',
                pageIndex: 0,
                x: 72,
                y: 72,
                width: 200,
                height: 40,
                rotation: 0,
                opacity: 1,
                content: 'Hello PDF',
                fontSize: 18,
                color: '#111827',
                align: 'left',
                bold: false,
            },
            {
                id: 'rect-1',
                kind: 'rect',
                pageIndex: 0,
                x: 80,
                y: 140,
                width: 120,
                height: 60,
                rotation: 0,
                opacity: 1,
                stroke: '#dc2626',
                fill: null,
                strokeWidth: 2,
            },
            {
                id: 'ink-1',
                kind: 'ink',
                pageIndex: 0,
                rotation: 0,
                opacity: 1,
                stroke: '#111827',
                strokeWidth: 3,
                points: [
                    { x: 100, y: 400 },
                    { x: 140, y: 430 },
                    { x: 180, y: 410 },
                ],
            },
        ];

        const result = await flattenEditedPdf({
            sourceBytes,
            overlays,
            images: {},
            pageLayouts: [letterLayout()],
            originalFilename: 'sample.pdf',
            fonts,
        });

        expect(result.filename).toBe('sample_edited.pdf');
        expect(result.bytes[0]).toBe(0x25);
        expect(result.bytes[1]).toBe(0x50);
        expect(result.bytes[2]).toBe(0x44);
        expect(result.bytes[3]).toBe(0x46);

        const output = await PDFDocument.load(result.bytes);
        expect(output.getPageCount()).toBe(1);
    });

    it('aborts flattening when the signal is aborted', async () => {
        const sourceBytes = await createSourcePdf(2);
        const controller = new AbortController();
        controller.abort();

        await expect(flattenEditedPdf({
            sourceBytes,
            overlays: [],
            images: {},
            pageLayouts: [letterLayout(0), letterLayout(1)],
            originalFilename: 'doc.pdf',
            signal: controller.signal,
        })).rejects.toBeInstanceOf(ProcessingAbortError);
    });
});
