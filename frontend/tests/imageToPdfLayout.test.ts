import { describe, expect, it } from 'vitest';

import {
    buildImagePdfFilename,
    computeImagePagePlacement,
    dedupeFilenames,
    detectImageFormat,
    normalizeImageRotation,
    readJpegExifOrientation,
    type ImagePagePlacement,
} from '@/lib/imageToPdfLayout';
import { PAGE_SIZE_PT, PDF_MAX_PAGE_DIMENSION_PT, PX_TO_PT } from '@/types/imageToPdf';

const round = (value: number): number => {
    const rounded = Math.round(value * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
};

const transformUnitCorner = (draw: ImagePagePlacement['draw'], u: number, v: number) => {
    const sx = u * draw.width;
    const sy = v * draw.height;
    const rad = (draw.rotateDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
        x: draw.x + (sx * cos) - (sy * sin),
        y: draw.y + (sx * sin) + (sy * cos),
    };
};

const buildJpegWithExifOrientation = (orientation: number, littleEndian: boolean): Uint8Array => {
    const tiff = new Uint8Array(26);
    const view = new DataView(tiff.buffer);
    view.setUint16(0, littleEndian ? 0x4949 : 0x4d4d, false);
    view.setUint16(2, 0x002a, littleEndian);
    view.setUint32(4, 8, littleEndian);
    view.setUint16(8, 1, littleEndian);
    view.setUint16(10, 0x0112, littleEndian);
    view.setUint16(12, 3, littleEndian);
    view.setUint32(14, 1, littleEndian);
    view.setUint16(18, orientation, littleEndian);
    view.setUint32(22, 0, littleEndian);

    const app1Length = 2 + 6 + tiff.length;
    const result = new Uint8Array(2 + 2 + app1Length + 2);
    const out = new DataView(result.buffer);
    out.setUint16(0, 0xffd8, false);
    out.setUint16(2, 0xffe1, false);
    out.setUint16(4, app1Length, false);
    result.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6);
    result.set(tiff, 12);
    out.setUint16(12 + tiff.length, 0xffd9, false);
    return result;
};

describe('imageToPdfLayout', () => {
    it('normalizes arbitrary 90-degree rotations including negatives', () => {
        expect(normalizeImageRotation(0)).toBe(0);
        expect(normalizeImageRotation(90)).toBe(90);
        expect(normalizeImageRotation(360)).toBe(0);
        expect(normalizeImageRotation(450)).toBe(90);
        expect(normalizeImageRotation(-90)).toBe(270);
        expect(normalizeImageRotation(-180)).toBe(180);
        expect(normalizeImageRotation(Number.NaN)).toBe(0);
    });

    it('uses auto orientation for A4, Letter, and Legal', () => {
        const landscapeA4 = computeImagePagePlacement({
            imageWidth: 1600,
            imageHeight: 900,
            rotation: 0,
            pageSize: 'a4',
            orientation: 'auto',
            margin: 'none',
            fitMode: 'contain',
        });
        expect(round(landscapeA4.pageWidth)).toBe(PAGE_SIZE_PT.a4.height);
        expect(round(landscapeA4.pageHeight)).toBe(PAGE_SIZE_PT.a4.width);

        const rotatedToLandscape = computeImagePagePlacement({
            imageWidth: 600,
            imageHeight: 1200,
            rotation: 90,
            pageSize: 'letter',
            orientation: 'auto',
            margin: 'none',
            fitMode: 'contain',
        });
        expect(rotatedToLandscape.pageWidth).toBe(PAGE_SIZE_PT.letter.height);
        expect(rotatedToLandscape.pageHeight).toBe(PAGE_SIZE_PT.letter.width);

        const forcedPortraitLegal = computeImagePagePlacement({
            imageWidth: 1600,
            imageHeight: 800,
            rotation: 0,
            pageSize: 'legal',
            orientation: 'portrait',
            margin: 'small',
            fitMode: 'contain',
        });
        expect(forcedPortraitLegal.pageWidth).toBe(PAGE_SIZE_PT.legal.width);
        expect(forcedPortraitLegal.pageHeight).toBe(PAGE_SIZE_PT.legal.height);
        expect(forcedPortraitLegal.contentRect).toEqual({
            x: 20,
            y: 20,
            width: 612 - 40,
            height: 1008 - 40,
        });
    });

    it('fits page size to image dimensions and clamps huge dimensions within PDF limits', () => {
        const fit = computeImagePagePlacement({
            imageWidth: 800,
            imageHeight: 600,
            rotation: 0,
            pageSize: 'fit',
            orientation: 'portrait',
            margin: 'big',
            fitMode: 'cover',
        });
        expect(round(fit.pageWidth)).toBe(round(800 * PX_TO_PT + 96));
        expect(round(fit.pageHeight)).toBe(round(600 * PX_TO_PT + 96));
        expect(fit.needsClip).toBe(false);

        const huge = computeImagePagePlacement({
            imageWidth: 40000,
            imageHeight: 20000,
            rotation: 0,
            pageSize: 'fit',
            orientation: 'auto',
            margin: 'none',
            fitMode: 'contain',
        });
        expect(huge.pageWidth).toBeLessThanOrEqual(PDF_MAX_PAGE_DIMENSION_PT);
        expect(huge.pageHeight).toBeLessThanOrEqual(PDF_MAX_PAGE_DIMENSION_PT);
        expect(round(huge.pageWidth / huge.pageHeight)).toBe(2);
    });

    it('sets needsClip only in cover mode when aspect overflows printable area', () => {
        const cover = computeImagePagePlacement({
            imageWidth: 1600,
            imageHeight: 900,
            rotation: 0,
            pageSize: 'a4',
            orientation: 'portrait',
            margin: 'small',
            fitMode: 'cover',
        });
        expect(cover.needsClip).toBe(true);
        expect(cover.draw.width).toBeGreaterThan(cover.contentRect.width);

        const contain = computeImagePagePlacement({
            imageWidth: 1600,
            imageHeight: 900,
            rotation: 0,
            pageSize: 'a4',
            orientation: 'portrait',
            margin: 'small',
            fitMode: 'contain',
        });
        expect(contain.needsClip).toBe(false);
        expect(contain.draw.width).toBeLessThanOrEqual(contain.contentRect.width + 0.01);
    });

    it('maps all 4 CW rotations so every corner lands on the centered page box', () => {
        const cornersByRotation = {
            0: { bl: [0, 0], br: [1, 0], tl: [0, 1], tr: [1, 1] },
            90: { bl: [1, 0], br: [1, 1], tl: [0, 0], tr: [0, 1] },
            180: { bl: [1, 1], br: [0, 1], tl: [1, 0], tr: [0, 0] },
            270: { bl: [0, 1], br: [0, 0], tl: [1, 1], tr: [1, 0] },
        } as const;

        for (const rotation of [0, 90, 180, 270] as const) {
            const placement = computeImagePagePlacement({
                imageWidth: 400,
                imageHeight: 200,
                rotation,
                pageSize: 'a4',
                orientation: 'portrait',
                margin: 'small',
                fitMode: 'contain',
            });

            const swapped = rotation === 90 || rotation === 270;
            const visW = swapped ? 200 : 400;
            const visH = swapped ? 400 : 200;
            const scale = Math.min(
                placement.contentRect.width / visW,
                placement.contentRect.height / visH
            );
            const expectedW = visW * scale;
            const expectedH = visH * scale;
            const left = placement.contentRect.x + ((placement.contentRect.width - expectedW) / 2);
            const bottom = placement.contentRect.y + ((placement.contentRect.height - expectedH) / 2);
            const right = left + expectedW;
            const top = bottom + expectedH;

            const expected = cornersByRotation[rotation];
            const bl = transformUnitCorner(placement.draw, expected.bl[0], expected.bl[1]);
            const br = transformUnitCorner(placement.draw, expected.br[0], expected.br[1]);
            const tl = transformUnitCorner(placement.draw, expected.tl[0], expected.tl[1]);
            const tr = transformUnitCorner(placement.draw, expected.tr[0], expected.tr[1]);

            expect(round(bl.x)).toBe(round(left));
            expect(round(bl.y)).toBe(round(bottom));
            expect(round(br.x)).toBe(round(right));
            expect(round(br.y)).toBe(round(bottom));
            expect(round(tl.x)).toBe(round(left));
            expect(round(tl.y)).toBe(round(top));
            expect(round(tr.x)).toBe(round(right));
            expect(round(tr.y)).toBe(round(top));
        }
    });

    it('detects magic bytes for JPEG, PNG, and other formats', () => {
        expect(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
        expect(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png');
        expect(detectImageFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe('other');
    });

    it('reads JPEG EXIF orientation for both little-endian and big-endian headers', () => {
        expect(readJpegExifOrientation(buildJpegWithExifOrientation(6, true))).toBe(6);
        expect(readJpegExifOrientation(buildJpegWithExifOrientation(3, false))).toBe(3);
        expect(readJpegExifOrientation(buildJpegWithExifOrientation(8, true))).toBe(8);
        expect(readJpegExifOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
        expect(readJpegExifOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(1);
    });

    it('builds and deduplicates output PDF filenames safely', () => {
        expect(buildImagePdfFilename('photo.jpg')).toBe('photo.pdf');
        expect(buildImagePdfFilename('C:\\scans\\page.01.webp')).toBe('page.01.pdf');
        expect(buildImagePdfFilename('')).toBe('image.pdf');

        expect(dedupeFilenames(['photo.pdf', 'Photo.pdf', 'photo_2.pdf', 'photo.pdf'])).toEqual([
            'photo.pdf',
            'Photo_2.pdf',
            'photo_2_2.pdf',
            'photo_3.pdf',
        ]);
    });
});
