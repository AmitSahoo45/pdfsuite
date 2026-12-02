import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { convertPreparedImagesToPdf } from '@/service/imageToPdfService';
import { ProcessingAbortError } from '@/service/processing';
import { PAGE_SIZE_PT, PX_TO_PT, type ImageToPdfOptions } from '@/types/imageToPdf';

const PNG_40X20_B64 =
    'iVBORw0KGgoAAAANSUhEUgAAACgAAAAUCAYAAAD/Rn+7AAAALElEQVR42u3OMQEAMAgDsDLlOAcRezgSBalJOoe9HCcoKCgoKCgoKCgo+GMB164Bpw99VF0AAAAASUVORK5CYII=';

const JPG_20X40_B64 =
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAoABQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKK/og/CQooooAKKKKACiiigAooooAKKKKAP//Z';

const decodeBase64 = (value: string): Uint8Array => Uint8Array.from(Buffer.from(value, 'base64'));

const DEFAULT_OPTIONS: ImageToPdfOptions = {
    pageSize: 'a4',
    orientation: 'auto',
    margin: 'small',
    fitMode: 'contain',
    mergeIntoSinglePdf: true,
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

describe('imageToPdfService', () => {
    it('converts a single PNG into a named PDF with auto landscape A4', async () => {
        const result = await convertPreparedImagesToPdf({
            images: [{
                name: 'banner.png',
                format: 'png',
                bytes: decodeBase64(PNG_40X20_B64),
                rotation: 0,
            }],
            options: DEFAULT_OPTIONS,
        });

        expect(result.warnings).toEqual([]);
        expect(result.outputs).toHaveLength(1);
        expect(result.outputs[0].filename).toBe('banner.pdf');

        const doc = await PDFDocument.load(result.outputs[0].bytes);
        expect(doc.getPageCount()).toBe(1);
        const page = doc.getPage(0);
        expect(round2(page.getWidth())).toBe(PAGE_SIZE_PT.a4.height);
        expect(round2(page.getHeight())).toBe(PAGE_SIZE_PT.a4.width);
    });

    it('merges mixed PNG and JPEG images with per-image rotation into images_to_pdf.pdf', async () => {
        const progressStages: number[] = [];
        const result = await convertPreparedImagesToPdf({
            images: [
                {
                    name: 'wide.png',
                    format: 'png',
                    bytes: decodeBase64(PNG_40X20_B64),
                    rotation: 0,
                },
                {
                    name: 'tall.jpg',
                    format: 'jpeg',
                    bytes: decodeBase64(JPG_20X40_B64),
                    rotation: 90,
                },
            ],
            options: DEFAULT_OPTIONS,
            onProgress: ({ completed }) => progressStages.push(completed),
        });

        expect(progressStages).toEqual([1, 2]);
        expect(result.outputs).toHaveLength(1);
        expect(result.outputs[0].filename).toBe('images_to_pdf.pdf');

        const doc = await PDFDocument.load(result.outputs[0].bytes);
        expect(doc.getPageCount()).toBe(2);
        expect(round2(doc.getPage(0).getWidth())).toBe(PAGE_SIZE_PT.a4.height);
        expect(round2(doc.getPage(1).getWidth())).toBe(PAGE_SIZE_PT.a4.height);
    });

    it('supports fit page size with margins and cover clipping mode', async () => {
        const fitResult = await convertPreparedImagesToPdf({
            images: [{
                name: 'fit.png',
                format: 'png',
                bytes: decodeBase64(PNG_40X20_B64),
                rotation: 0,
            }],
            options: {
                pageSize: 'fit',
                orientation: 'portrait',
                margin: 'small',
                fitMode: 'contain',
                mergeIntoSinglePdf: true,
            },
        });
        const fitDoc = await PDFDocument.load(fitResult.outputs[0].bytes);
        expect(round2(fitDoc.getPage(0).getWidth())).toBe(round2((40 * PX_TO_PT) + 40));
        expect(round2(fitDoc.getPage(0).getHeight())).toBe(round2((20 * PX_TO_PT) + 40));

        const coverResult = await convertPreparedImagesToPdf({
            images: [{
                name: 'cover.jpg',
                format: 'jpeg',
                bytes: decodeBase64(JPG_20X40_B64),
                rotation: 180,
            }],
            options: {
                pageSize: 'letter',
                orientation: 'landscape',
                margin: 'small',
                fitMode: 'cover',
                mergeIntoSinglePdf: true,
            },
        });
        const coverDoc = await PDFDocument.load(coverResult.outputs[0].bytes);
        expect(coverDoc.getPage(0).getWidth()).toBe(PAGE_SIZE_PT.letter.height);
        expect(coverDoc.getPage(0).getHeight()).toBe(PAGE_SIZE_PT.letter.width);
    });

    it('creates separate deduplicated PDFs when mergeIntoSinglePdf is false', async () => {
        const result = await convertPreparedImagesToPdf({
            images: [
                {
                    name: 'photo.png',
                    format: 'png',
                    bytes: decodeBase64(PNG_40X20_B64),
                    rotation: 0,
                },
                {
                    name: 'photo.jpg',
                    format: 'jpeg',
                    bytes: decodeBase64(JPG_20X40_B64),
                    rotation: 270,
                },
            ],
            options: {
                ...DEFAULT_OPTIONS,
                mergeIntoSinglePdf: false,
            },
        });

        expect(result.warnings).toEqual([]);
        expect(result.outputs.map((item) => item.filename)).toEqual([
            'photo.pdf',
            'photo_2.pdf',
        ]);
        for (const output of result.outputs) {
            const doc = await PDFDocument.load(output.bytes);
            expect(doc.getPageCount()).toBe(1);
        }
    });

    it('uses embed fallback when primary image bytes fail to embed', async () => {
        const result = await convertPreparedImagesToPdf({
            images: [{
                name: 'tricky.jpg',
                format: 'jpeg',
                bytes: new Uint8Array([1, 2, 3, 4]),
                rotation: 0,
                onEmbedErrorFallback: async () => ({
                    format: 'png',
                    bytes: decodeBase64(PNG_40X20_B64),
                }),
            }],
            options: DEFAULT_OPTIONS,
        });

        expect(result.warnings).toEqual([]);
        expect(result.outputs).toHaveLength(1);
        const doc = await PDFDocument.load(result.outputs[0].bytes);
        expect(doc.getPageCount()).toBe(1);
    });

    it('warns on corrupt image when another succeeds, and throws when all fail or aborted', async () => {
        const partial = await convertPreparedImagesToPdf({
            images: [
                {
                    name: 'bad.png',
                    format: 'png',
                    bytes: new Uint8Array([0, 1, 2]),
                    rotation: 0,
                },
                {
                    name: 'good.jpg',
                    format: 'jpeg',
                    bytes: decodeBase64(JPG_20X40_B64),
                    rotation: 0,
                },
            ],
            options: DEFAULT_OPTIONS,
        });
        expect(partial.warnings).toHaveLength(1);
        expect(partial.warnings[0].fileName).toBe('bad.png');
        expect(partial.outputs).toHaveLength(1);

        await expect(convertPreparedImagesToPdf({
            images: [{
                name: 'bad.png',
                format: 'png',
                bytes: new Uint8Array([0, 1, 2]),
                rotation: 0,
            }],
            options: DEFAULT_OPTIONS,
        })).rejects.toThrow(/No images could be converted/);

        const controller = new AbortController();
        controller.abort();
        await expect(convertPreparedImagesToPdf({
            images: [{
                name: 'good.png',
                format: 'png',
                bytes: decodeBase64(PNG_40X20_B64),
                rotation: 0,
            }],
            options: DEFAULT_OPTIONS,
            signal: controller.signal,
        })).rejects.toBeInstanceOf(ProcessingAbortError);
    });
});
