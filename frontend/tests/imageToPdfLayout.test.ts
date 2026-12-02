import { describe, expect, it } from 'vitest';

import {
    applyAffine,
    buildImagePdfFilename,
    compareFileNames,
    computeImageDrawMatrix,
    computeImagePagePlacement,
    dedupeFilenames,
    detectImageFormat,
    exifOrientationUnitMatrix,
    normalizeImageRotation,
    orientedSize,
    readEmbeddableImageInfo,
    readJpegDimensions,
    readJpegExifOrientation,
    readPngDimensions,
    type ImagePagePlacement,
} from '@/lib/imageToPdfLayout';
import {
    DEFAULT_IMAGE_TO_PDF_OPTIONS,
    MARGIN_PT,
    PAGE_SIZE_PT,
    PDF_MAX_PAGE_DIMENSION_PT,
    PDF_MIN_PAGE_DIMENSION_PT,
    PX_TO_PT,
    type ImagePageMargin,
} from '@/types/imageToPdf';

const round = (value: number): number => {
    const rounded = Math.round(value * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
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

/** SOI + APP0 + SOF0 (width x height) + EOI: enough header for size parsing. */
const buildJpegHeader = (width: number, height: number): Uint8Array => {
    const bytes = new Uint8Array([
        0xff, 0xd8,
        0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
        0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00,
        0xff, 0xd9,
    ]);
    return bytes;
};

type Corner = 'tl' | 'tr' | 'br' | 'bl';

/** Corners of the PDF image unit square for the STORED pixels (first row is at v = 1). */
const STORED_CORNERS: Record<Corner, [number, number]> = {
    tl: [0, 1],
    tr: [1, 1],
    br: [1, 0],
    bl: [0, 0],
};

/**
 * EXIF spec: where the stored image's 0th row / 0th column end up when displayed. Written
 * from the spec table (not from the implementation): stored corner -> visual corner.
 */
const EXIF_VISUAL_CORNERS: Record<number, Record<Corner, Corner>> = {
    1: { tl: 'tl', tr: 'tr', br: 'br', bl: 'bl' },
    2: { tl: 'tr', tr: 'tl', br: 'bl', bl: 'br' },
    3: { tl: 'br', tr: 'bl', br: 'tl', bl: 'tr' },
    4: { tl: 'bl', tr: 'br', br: 'tr', bl: 'tl' },
    5: { tl: 'tl', tr: 'bl', br: 'br', bl: 'tr' },
    6: { tl: 'tr', tr: 'br', br: 'bl', bl: 'tl' },
    7: { tl: 'br', tr: 'tr', br: 'tl', bl: 'bl' },
    8: { tl: 'bl', tr: 'tl', br: 'tr', bl: 'br' },
};

/** A clockwise quarter turn moves each visual corner one step: tl -> tr -> br -> bl -> tl. */
const rotateCornerCw = (corner: Corner, rotation: number): Corner => {
    const order: Corner[] = ['tl', 'tr', 'br', 'bl'];
    return order[(order.indexOf(corner) + (rotation / 90)) % 4];
};

const boxCorner = (placement: ImagePagePlacement, corner: Corner) => {
    const { x, y, width, height } = placement.box;
    return {
        tl: { x, y: y + height },
        tr: { x: x + width, y: y + height },
        br: { x: x + width, y },
        bl: { x, y },
    }[corner];
};

const expectCornersOnBox = (placement: ImagePagePlacement, orientation: number) => {
    const matrix = computeImageDrawMatrix(placement, orientation);
    for (const stored of Object.keys(STORED_CORNERS) as Corner[]) {
        const [u, v] = STORED_CORNERS[stored];
        const landed = applyAffine(matrix, u, v);
        const visual = rotateCornerCw(EXIF_VISUAL_CORNERS[orientation][stored], placement.rotation);
        const expected = boxCorner(placement, visual);
        expect(landed.x, `o=${orientation} r=${placement.rotation} ${stored}.x`).toBeCloseTo(expected.x, 6);
        expect(landed.y, `o=${orientation} r=${placement.rotation} ${stored}.y`).toBeCloseTo(expected.y, 6);
    }
};

describe('imageToPdf defaults and margins', () => {
    it('matches iLovePDF defaults: Fit, portrait, no margin, merge on', () => {
        expect(DEFAULT_IMAGE_TO_PDF_OPTIONS).toEqual({
            pageSize: 'fit',
            orientation: 'portrait',
            margin: 'none',
            fitMode: 'contain',
            mergeIntoSinglePdf: true,
        });
    });

    it('uses margins of exactly 0 / 20 / 40 pt', () => {
        expect(MARGIN_PT).toEqual({ none: 0, small: 20, big: 40 });
    });
});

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
        expect(round(fit.pageWidth)).toBe(round((800 * PX_TO_PT) + (2 * 40)));
        expect(round(fit.pageHeight)).toBe(round((600 * PX_TO_PT) + (2 * 40)));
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

    it('never makes a Fit page smaller than 3 pt, and keeps the image inside the page', () => {
        for (const [w, h] of [[1, 1], [1, 4000], [3, 2]] as const) {
            for (const margin of ['none', 'big'] as const) {
                const placement = computeImagePagePlacement({
                    imageWidth: w,
                    imageHeight: h,
                    rotation: 0,
                    pageSize: 'fit',
                    orientation: 'portrait',
                    margin,
                    fitMode: 'contain',
                });
                expect(placement.pageWidth).toBeGreaterThanOrEqual(PDF_MIN_PAGE_DIMENSION_PT);
                expect(placement.pageHeight).toBeGreaterThanOrEqual(PDF_MIN_PAGE_DIMENSION_PT);
                expect(placement.box.x).toBeGreaterThanOrEqual(0);
                expect(placement.box.y).toBeGreaterThanOrEqual(0);
                expect(placement.box.x + placement.box.width).toBeLessThanOrEqual(placement.pageWidth + 1e-9);
                expect(placement.box.y + placement.box.height).toBeLessThanOrEqual(placement.pageHeight + 1e-9);
                expect(round(placement.box.width / placement.box.height)).toBe(round(w / h));
            }
        }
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
        expect(cover.box.width).toBeGreaterThan(cover.contentRect.width);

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
        expect(contain.box.width).toBeLessThanOrEqual(contain.contentRect.width + 0.01);
    });

    it('lays out fit / A4 / letter x portrait / landscape x every margin with user rotation', () => {
        const margins: ImagePageMargin[] = ['none', 'small', 'big'];
        for (const pageSize of ['fit', 'a4', 'letter'] as const) {
            for (const orientation of ['portrait', 'landscape'] as const) {
                for (const margin of margins) {
                    for (const rotation of [0, 90, 180, 270]) {
                        const placement = computeImagePagePlacement({
                            imageWidth: 400,
                            imageHeight: 300,
                            rotation,
                            pageSize,
                            orientation,
                            margin,
                            fitMode: 'contain',
                        });
                        const label = `${pageSize}/${orientation}/${margin}/${rotation}`;
                        const quarter = rotation % 180 !== 0;
                        const visW = quarter ? 300 : 400;
                        const visH = quarter ? 400 : 300;
                        const marginPt = MARGIN_PT[margin];

                        if (pageSize === 'fit') {
                            // Orientation has no effect on Fit: the page follows the (rotated) image.
                            expect(round(placement.pageWidth), label).toBe(round((visW * PX_TO_PT) + (2 * marginPt)));
                            expect(round(placement.pageHeight), label).toBe(round((visH * PX_TO_PT) + (2 * marginPt)));
                        } else {
                            const base = PAGE_SIZE_PT[pageSize];
                            const expectedW = orientation === 'landscape' ? base.height : base.width;
                            const expectedH = orientation === 'landscape' ? base.width : base.height;
                            expect(placement.pageWidth, label).toBe(expectedW);
                            expect(placement.pageHeight, label).toBe(expectedH);
                        }

                        expect(round(placement.contentRect.x), label).toBe(marginPt);
                        expect(round(placement.contentRect.y), label).toBe(marginPt);
                        expect(round(placement.box.width / placement.box.height), label).toBe(round(visW / visH));
                        expect(placement.box.x, label).toBeGreaterThanOrEqual(marginPt - 1e-9);
                        expect(placement.box.y, label).toBeGreaterThanOrEqual(marginPt - 1e-9);
                        expect(placement.box.x + placement.box.width, label)
                            .toBeLessThanOrEqual(placement.pageWidth - marginPt + 1e-9);
                        expect(placement.box.y + placement.box.height, label)
                            .toBeLessThanOrEqual(placement.pageHeight - marginPt + 1e-9);
                        expectCornersOnBox(placement, 1);
                    }
                }
            }
        }
    });

    it('maps the four image corners for all 8 EXIF orientations, with and without user rotation', () => {
        for (let orientation = 1; orientation <= 8; orientation++) {
            const stored = { width: 400, height: 200 };
            const upright = orientedSize(stored.width, stored.height, orientation);
            expect(upright).toEqual(orientation >= 5 ? { width: 200, height: 400 } : stored);

            for (const rotation of [0, 90, 180, 270]) {
                const placement = computeImagePagePlacement({
                    imageWidth: upright.width,
                    imageHeight: upright.height,
                    rotation,
                    pageSize: 'a4',
                    orientation: 'portrait',
                    margin: 'small',
                    fitMode: 'contain',
                });
                expectCornersOnBox(placement, orientation);
            }
        }
    });

    it('keeps every EXIF unit matrix inside the unit square (a symmetry of the square)', () => {
        for (let orientation = 1; orientation <= 8; orientation++) {
            const matrix = exifOrientationUnitMatrix(orientation);
            const landed = (Object.values(STORED_CORNERS)).map(([u, v]) => applyAffine(matrix, u, v));
            const keys = landed.map((p) => `${round(p.x)},${round(p.y)}`).sort();
            expect(keys).toEqual(['0,0', '0,1', '1,0', '1,1']);
            // Mirrored orientations flip handedness (negative determinant).
            const det = (matrix[0] * matrix[3]) - (matrix[1] * matrix[2]);
            expect(det).toBe([2, 4, 5, 7].includes(orientation) ? -1 : 1);
        }
    });

    it('detects magic bytes for JPEG, PNG, TIFF (both byte orders), and other formats', () => {
        expect(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
        expect(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png');
        expect(detectImageFormat(new Uint8Array([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]))).toBe('tiff');
        expect(detectImageFormat(new Uint8Array([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8]))).toBe('tiff');
        expect(detectImageFormat(new Uint8Array([0x49, 0x49, 0x2b, 0x00]))).toBe('other');
        expect(detectImageFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe('other');
    });

    it('reads JPEG EXIF orientation for both little-endian and big-endian headers', () => {
        for (let orientation = 1; orientation <= 8; orientation++) {
            expect(readJpegExifOrientation(buildJpegWithExifOrientation(orientation, true))).toBe(orientation);
            expect(readJpegExifOrientation(buildJpegWithExifOrientation(orientation, false))).toBe(orientation);
        }
        expect(readJpegExifOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
        expect(readJpegExifOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(1);
    });

    it('reads JPEG/PNG header sizes and reports upright size for EXIF-rotated JPEGs', () => {
        expect(readJpegDimensions(buildJpegHeader(640, 480))).toEqual({ width: 640, height: 480 });
        expect(readJpegDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();

        const png = new Uint8Array(24);
        png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
        new DataView(png.buffer).setUint32(16, 300, false);
        new DataView(png.buffer).setUint32(20, 120, false);
        expect(readPngDimensions(png)).toEqual({ width: 300, height: 120 });
        expect(readEmbeddableImageInfo(png)).toEqual({ format: 'png', width: 300, height: 120, orientation: 1 });

        const exif6 = buildJpegWithExifOrientation(6, true);
        const header = buildJpegHeader(640, 480);
        const rotated = new Uint8Array(exif6.length + header.length - 4);
        rotated.set(exif6.subarray(0, exif6.length - 2), 0);
        rotated.set(header.subarray(2), exif6.length - 2);
        expect(readEmbeddableImageInfo(rotated)).toEqual({ format: 'jpeg', width: 480, height: 640, orientation: 6 });
    });

    it('builds and deduplicates output PDF filenames safely', () => {
        expect(buildImagePdfFilename('photo.jpg')).toBe('photo.pdf');
        expect(buildImagePdfFilename('C:\\scans\\page.01.webp')).toBe('page.01.pdf');
        expect(buildImagePdfFilename('scan.tiff')).toBe('scan.pdf');
        expect(buildImagePdfFilename('')).toBe('image.pdf');

        expect(dedupeFilenames(['photo.pdf', 'Photo.pdf', 'photo_2.pdf', 'photo.pdf'])).toEqual([
            'photo.pdf',
            'Photo_2.pdf',
            'photo_2_2.pdf',
            'photo_3.pdf',
        ]);
    });

    it('sorts file names numerically and case-insensitively', () => {
        const names = ['scan10.jpg', 'Scan2.jpg', 'scan1.jpg', 'scan9.jpg'];
        expect([...names].sort(compareFileNames)).toEqual(['scan1.jpg', 'Scan2.jpg', 'scan9.jpg', 'scan10.jpg']);
        expect([...names].sort((a, b) => compareFileNames(b, a))).toEqual(['scan10.jpg', 'scan9.jpg', 'Scan2.jpg', 'scan1.jpg']);
    });
});
