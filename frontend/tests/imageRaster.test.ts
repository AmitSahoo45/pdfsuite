import { describe, expect, it } from 'vitest';

import {
    downscaleRgba,
    fitToPixelBudget,
    fitWithinEdge,
    hasTransparency,
    isReducedResolutionTiffImage,
    orientRgba,
    readTiffOrientation,
    readTiffSize,
    selectTiffPageIndices,
} from '@/lib/imageRaster';
import { IMAGE_TO_PDF_MAX_PIXELS } from '@/types/imageToPdf';

/** Stored image whose pixel (col, row) has red = col, green = row, alpha = 255. */
const makeGradient = (width: number, height: number): Uint8Array => {
    const data = new Uint8Array(width * height * 4);
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const index = ((row * width) + col) * 4;
            data[index] = col;
            data[index + 1] = row;
            data[index + 3] = 255;
        }
    }
    return data;
};

const pixelAt = (data: ArrayLike<number>, width: number, col: number, row: number) => {
    const index = ((row * width) + col) * 4;
    return [data[index], data[index + 1]];
};

describe('imageRaster pixel budget and thumbnails', () => {
    it('scales to the 16,777,216 px iOS canvas budget by area, not by a long-edge cap', () => {
        expect(IMAGE_TO_PDF_MAX_PIXELS).toBe(16_777_216);

        const photo = fitToPixelBudget(8064, 6048);
        expect([photo.width, photo.height]).toEqual([4729, 3547]);
        expect(photo.width * photo.height).toBeLessThanOrEqual(IMAGE_TO_PDF_MAX_PIXELS);

        const panorama = fitToPixelBudget(12000, 4000);
        expect([panorama.width, panorama.height]).toEqual([7094, 2364]);
        expect(panorama.width * panorama.height).toBeLessThanOrEqual(IMAGE_TO_PDF_MAX_PIXELS);

        expect(fitToPixelBudget(4096, 4096)).toEqual({ width: 4096, height: 4096, scale: 1 });
        expect(fitToPixelBudget(6000, 2000)).toEqual({ width: 6000, height: 2000, scale: 1 });
    });

    it('fits thumbnails within the long edge without upscaling', () => {
        expect(fitWithinEdge(4000, 3000, 320)).toEqual({ width: 320, height: 240 });
        expect(fitWithinEdge(100, 50, 320)).toEqual({ width: 100, height: 50 });
        expect(fitWithinEdge(1, 10000, 320)).toEqual({ width: 1, height: 320 });
    });

    it('detects real transparency only', () => {
        expect(hasTransparency(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]))).toBe(false);
        expect(hasTransparency(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 254]))).toBe(true);
    });

    it('box-filters RGBA when downscaling', () => {
        const source = new Uint8Array([
            0, 0, 0, 255, 100, 100, 100, 255,
            200, 200, 200, 255, 40, 40, 40, 255,
        ]);
        expect(Array.from(downscaleRgba(source, 2, 2, 1, 1))).toEqual([85, 85, 85, 255]);
    });
});

describe('imageRaster orientation', () => {
    // Visual corner that each stored corner lands on, per the EXIF/TIFF Orientation table.
    const EXPECTED: Record<number, { tl: string; tr: string; bl: string }> = {
        1: { tl: 'tl', tr: 'tr', bl: 'bl' },
        2: { tl: 'tr', tr: 'tl', bl: 'br' },
        3: { tl: 'br', tr: 'bl', bl: 'tr' },
        4: { tl: 'bl', tr: 'br', bl: 'tl' },
        5: { tl: 'tl', tr: 'bl', bl: 'tr' },
        6: { tl: 'tr', tr: 'br', bl: 'tl' },
        7: { tl: 'br', tr: 'tr', bl: 'bl' },
        8: { tl: 'bl', tr: 'tl', bl: 'br' },
    };

    it('applies all 8 orientations (rotations and mirrors) to RGBA pixels', () => {
        const width = 3;
        const height = 2;
        const stored = makeGradient(width, height);
        const storedCorners = {
            tl: [0, 0],
            tr: [width - 1, 0],
            bl: [0, height - 1],
        } as const;

        for (let orientation = 1; orientation <= 8; orientation++) {
            const oriented = orientRgba(stored, width, height, orientation);
            const swapped = orientation >= 5;
            expect(oriented.width).toBe(swapped ? height : width);
            expect(oriented.height).toBe(swapped ? width : height);

            const visual = {
                tl: [0, 0],
                tr: [oriented.width - 1, 0],
                bl: [0, oriented.height - 1],
                br: [oriented.width - 1, oriented.height - 1],
            } as Record<string, [number, number]>;

            for (const corner of ['tl', 'tr', 'bl'] as const) {
                const [col, row] = storedCorners[corner];
                const [vx, vy] = visual[EXPECTED[orientation][corner]];
                expect(pixelAt(oriented.data, oriented.width, vx, vy), `o=${orientation} ${corner}`)
                    .toEqual([col, row]);
            }
        }
    });
});

describe('imageRaster TIFF page selection', () => {
    it('keeps full-resolution pages and skips reduced-resolution sub-images', () => {
        const ifds = [
            { t256: [2000], t257: [3000] },
            { t254: [1], t256: [200], t257: [300] },
            { t254: [0], t256: [2000], t257: [3000], t274: [6] },
            { t254: [2], t256: [100], t257: [100] },
            { t254: [3], t256: [100], t257: [100] },
            { t256: [0], t257: [100] },
            {},
        ];
        expect(selectTiffPageIndices(ifds)).toEqual([0, 2, 3]);
        expect(isReducedResolutionTiffImage(ifds[1])).toBe(true);
        expect(isReducedResolutionTiffImage(ifds[3])).toBe(false);
        expect(readTiffSize(ifds[2])).toEqual({ width: 2000, height: 3000 });
    });

    it('works on IFDs decoded by utif2 from a hand-built TIFF, applying tag 274', async () => {
        type Utif = typeof import('utif2');
        const loaded = await import('utif2') as unknown as Utif & { default?: Utif };
        const UTIF = typeof loaded.decode === 'function' ? loaded : loaded.default!;

        const buffer = UTIF.encodeImage(makeGradient(3, 2), 3, 2, { t274: [6] } as never);
        const ifds = UTIF.decode(buffer);
        const withThumbnail = [...ifds, { t254: [1], t256: [1], t257: [1] }] as unknown as Array<Record<string, unknown>>;
        expect(selectTiffPageIndices(withThumbnail)).toEqual([0]);

        const ifd = ifds[0];
        expect(readTiffSize(ifd as unknown as Record<string, unknown>)).toEqual({ width: 3, height: 2 });
        expect(readTiffOrientation(ifd as unknown as Record<string, unknown>)).toBe(6);

        UTIF.decodeImage(buffer, ifd);
        const upright = orientRgba(UTIF.toRGBA8(ifd), ifd.width, ifd.height, 6);
        expect([upright.width, upright.height]).toEqual([2, 3]);
        // Orientation 6: the stored top-left pixel is shown at the top-right.
        expect(pixelAt(upright.data, upright.width, 1, 0)).toEqual([0, 0]);
        expect(pixelAt(upright.data, upright.width, 0, 0)).toEqual([0, 1]);
    });

    it('reads the TIFF orientation tag (274), defaulting to 1', () => {
        expect(readTiffOrientation({ t274: [6] })).toBe(6);
        expect(readTiffOrientation({ t274: [8] })).toBe(8);
        expect(readTiffOrientation({ t274: [0] })).toBe(1);
        expect(readTiffOrientation({ t274: [9] })).toBe(1);
        expect(readTiffOrientation({})).toBe(1);
    });
});
