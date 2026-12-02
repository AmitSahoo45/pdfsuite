import {
    exifOrientationCanvasTransform,
    normalizeExifOrientation,
    orientedSize,
} from '@/lib/imageToPdfLayout';
import { IMAGE_TO_PDF_MAX_PIXELS } from '@/types/imageToPdf';

/** Pure pixel helpers shared by the browser rasterizer (imagePrepare) and node tests. */

export interface RgbaImage {
    data: Uint8ClampedArray;
    width: number;
    height: number;
}

/** Largest size with the same aspect whose area fits the pixel budget (never upscales). */
export const fitToPixelBudget = (
    width: number,
    height: number,
    maxPixels = IMAGE_TO_PDF_MAX_PIXELS
): { width: number; height: number; scale: number } => {
    const area = width * height;
    const scale = area > maxPixels ? Math.sqrt(maxPixels / area) : 1;
    return {
        width: Math.max(1, Math.floor(width * scale)),
        height: Math.max(1, Math.floor(height * scale)),
        scale,
    };
};

/** Size that fits within `edge` on the longest side (never upscales). */
export const fitWithinEdge = (
    width: number,
    height: number,
    edge: number
): { width: number; height: number } => {
    const scale = Math.min(1, edge / Math.max(width, height));
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    };
};

const toClamped = (source: ArrayLike<number>): Uint8ClampedArray => (
    source instanceof Uint8Array || source instanceof Uint8ClampedArray
        ? new Uint8ClampedArray(source.buffer as ArrayBuffer, source.byteOffset, source.byteLength)
        : Uint8ClampedArray.from(source)
);

/** True when any pixel is not fully opaque. */
export const hasTransparency = (rgba: ArrayLike<number>): boolean => {
    for (let index = 3; index < rgba.length; index += 4) {
        if (rgba[index] !== 255)
            return true;
    }
    return false;
};

/** Area-average (box filter) downscale of an RGBA buffer. */
export const downscaleRgba = (
    source: ArrayLike<number>,
    width: number,
    height: number,
    targetWidth: number,
    targetHeight: number
): Uint8ClampedArray => {
    if (targetWidth >= width && targetHeight >= height)
        return toClamped(source);

    const output = new Uint8ClampedArray(targetWidth * targetHeight * 4);
    for (let ty = 0; ty < targetHeight; ty++) {
        const sy0 = Math.floor((ty * height) / targetHeight);
        const sy1 = Math.max(sy0 + 1, Math.floor(((ty + 1) * height) / targetHeight));
        for (let tx = 0; tx < targetWidth; tx++) {
            const sx0 = Math.floor((tx * width) / targetWidth);
            const sx1 = Math.max(sx0 + 1, Math.floor(((tx + 1) * width) / targetWidth));
            let r = 0;
            let g = 0;
            let b = 0;
            let a = 0;
            for (let sy = sy0; sy < sy1; sy++) {
                let index = ((sy * width) + sx0) * 4;
                for (let sx = sx0; sx < sx1; sx++) {
                    r += source[index];
                    g += source[index + 1];
                    b += source[index + 2];
                    a += source[index + 3];
                    index += 4;
                }
            }
            const count = (sy1 - sy0) * (sx1 - sx0);
            const out = ((ty * targetWidth) + tx) * 4;
            output[out] = r / count;
            output[out + 1] = g / count;
            output[out + 2] = b / count;
            output[out + 3] = a / count;
        }
    }
    return output;
};

/** Applies an EXIF/TIFF orientation (1-8, including mirrors) to an RGBA buffer. */
export const orientRgba = (
    source: ArrayLike<number>,
    width: number,
    height: number,
    orientation: number
): RgbaImage => {
    const normalized = normalizeExifOrientation(orientation);
    const size = orientedSize(width, height, normalized);
    if (normalized === 1)
        return { data: toClamped(source), ...size };

    const [a, b, c, d, e, f] = exifOrientationCanvasTransform(normalized, width, height);
    const output = new Uint8ClampedArray(size.width * size.height * 4);
    for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
            const cx = col + 0.5;
            const cy = row + 0.5;
            const dx = Math.floor((a * cx) + (c * cy) + e);
            const dy = Math.floor((b * cx) + (d * cy) + f);
            const from = ((row * width) + col) * 4;
            const to = ((dy * size.width) + dx) * 4;
            output[to] = source[from];
            output[to + 1] = source[from + 1];
            output[to + 2] = source[from + 2];
            output[to + 3] = source[from + 3];
        }
    }
    return { data: output, ...size };
};

type TiffIfdLike = Record<string, unknown>;

const firstTagValue = (ifd: TiffIfdLike, tag: string): number | undefined => {
    const value = ifd[tag];
    if (typeof value === 'number')
        return value;
    if (Array.isArray(value) && typeof value[0] === 'number')
        return value[0];
    return undefined;
};

/** NewSubfileType (tag 254) bit 0 marks a reduced-resolution copy (thumbnail/preview). */
export const isReducedResolutionTiffImage = (ifd: TiffIfdLike): boolean =>
    ((firstTagValue(ifd, 't254') ?? 0) & 1) === 1;

export const readTiffSize = (ifd: TiffIfdLike): { width: number; height: number } => ({
    width: firstTagValue(ifd, 't256') ?? 0,
    height: firstTagValue(ifd, 't257') ?? 0,
});

/** TIFF Orientation (tag 274) uses the same 1-8 values as EXIF. */
export const readTiffOrientation = (ifd: TiffIfdLike): number =>
    normalizeExifOrientation(firstTagValue(ifd, 't274'));

/** Indices of the IFDs that are real pages: full resolution and with a size. */
export const selectTiffPageIndices = (ifds: TiffIfdLike[]): number[] => {
    const indices: number[] = [];
    ifds.forEach((ifd, index) => {
        const { width, height } = readTiffSize(ifd);
        if (width > 0 && height > 0 && !isReducedResolutionTiffImage(ifd))
            indices.push(index);
    });
    return indices;
};
