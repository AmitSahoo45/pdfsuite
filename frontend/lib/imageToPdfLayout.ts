import {
    MARGIN_PT,
    PAGE_SIZE_PT,
    PDF_MAX_PAGE_DIMENSION_PT,
    PDF_MIN_PAGE_DIMENSION_PT,
    PX_TO_PT,
    type ImageFitMode,
    type ImagePageMargin,
    type ImagePageOrientation,
    type ImagePageSize,
} from '@/types/imageToPdf';

export type DetectedImageFormat = 'jpeg' | 'png' | 'tiff' | 'other';

/**
 * 2D affine matrix [a, b, c, d, e, f] mapping (x, y) to (a*x + c*y + e, b*x + d*y + f).
 * Same convention as the PDF `cm` operator and canvas `setTransform`.
 */
export type AffineMatrix = [number, number, number, number, number, number];

export interface ImageRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface ImagePlacementInput {
    /** Upright pixel width (EXIF/TIFF orientation already applied). */
    imageWidth: number;
    /** Upright pixel height (EXIF/TIFF orientation already applied). */
    imageHeight: number;
    /** User rotation, clockwise, in degrees. */
    rotation: number;
    pageSize: ImagePageSize;
    orientation: ImagePageOrientation;
    margin: ImagePageMargin;
    fitMode: ImageFitMode;
}

export interface ImagePagePlacement {
    pageWidth: number;
    pageHeight: number;
    /** Printable area (page minus margins). PDF coordinates, origin bottom-left. */
    contentRect: ImageRect;
    /** Axis-aligned box the (rotated) image fills. PDF coordinates, origin bottom-left. */
    box: ImageRect;
    needsClip: boolean;
    rotation: 0 | 90 | 180 | 270;
}

export const normalizeImageRotation = (rotation: number): 0 | 90 | 180 | 270 => {
    if (!Number.isFinite(rotation))
        return 0;
    const snapped = Math.round(rotation / 90) * 90;
    const normalized = ((snapped % 360) + 360) % 360;
    if (normalized === 90 || normalized === 180 || normalized === 270)
        return normalized;
    return 0;
};

export const normalizeExifOrientation = (orientation: unknown): number => {
    const value = Number(orientation);
    return Number.isInteger(value) && value >= 1 && value <= 8 ? value : 1;
};

/** Orientations 5-8 store the image transposed, so the upright width/height are swapped. */
export const exifOrientationSwapsAxes = (orientation: number): boolean =>
    normalizeExifOrientation(orientation) >= 5;

export const orientedSize = (
    storedWidth: number,
    storedHeight: number,
    orientation: number
): { width: number; height: number } => (
    exifOrientationSwapsAxes(orientation)
        ? { width: storedHeight, height: storedWidth }
        : { width: storedWidth, height: storedHeight }
);

export const detectImageFormat = (bytes: Uint8Array): DetectedImageFormat => {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
        return 'jpeg';

    if (
        bytes.length >= 8
        && bytes[0] === 0x89
        && bytes[1] === 0x50
        && bytes[2] === 0x4e
        && bytes[3] === 0x47
        && bytes[4] === 0x0d
        && bytes[5] === 0x0a
        && bytes[6] === 0x1a
        && bytes[7] === 0x0a
    )
        return 'png';

    if (bytes.length >= 4) {
        const littleEndianTiff = bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
        const bigEndianTiff = bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a;
        if (littleEndianTiff || bigEndianTiff)
            return 'tiff';
    }

    return 'other';
};

const JPEG_SOF_MARKERS = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/** Stored (not orientation-corrected) JPEG size from the SOF segment, or null. */
export const readJpegDimensions = (bytes: Uint8Array): { width: number; height: number } | null => {
    if (detectImageFormat(bytes) !== 'jpeg')
        return null;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;

    while (offset + 3 < view.byteLength) {
        if (view.getUint8(offset) !== 0xff)
            return null;
        while (offset < view.byteLength && view.getUint8(offset) === 0xff)
            offset += 1;
        if (offset >= view.byteLength)
            return null;

        const marker = view.getUint8(offset);
        offset += 1;

        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7))
            continue;
        if (marker === 0xd9 || marker === 0xda || offset + 2 > view.byteLength)
            return null;

        const segmentLength = view.getUint16(offset, false);
        if (segmentLength < 2)
            return null;

        if (JPEG_SOF_MARKERS.has(marker)) {
            if (offset + 7 > view.byteLength)
                return null;
            const height = view.getUint16(offset + 3, false);
            const width = view.getUint16(offset + 5, false);
            return width > 0 && height > 0 ? { width, height } : null;
        }

        offset += segmentLength;
    }

    return null;
};

/** PNG size from the IHDR chunk, or null. */
export const readPngDimensions = (bytes: Uint8Array): { width: number; height: number } | null => {
    if (detectImageFormat(bytes) !== 'png' || bytes.length < 24)
        return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return width > 0 && height > 0 ? { width, height } : null;
};

export const readJpegExifOrientation = (bytes: Uint8Array): number => {
    if (detectImageFormat(bytes) !== 'jpeg')
        return 1;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;

    while (offset + 1 < view.byteLength) {
        if (view.getUint8(offset) !== 0xff)
            break;

        while (offset < view.byteLength && view.getUint8(offset) === 0xff)
            offset += 1;

        if (offset >= view.byteLength)
            break;

        const marker = view.getUint8(offset);
        offset += 1;

        if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7))
            continue;

        if (marker === 0xda)
            break;

        if (offset + 2 > view.byteLength)
            break;

        const segmentLength = view.getUint16(offset, false);
        if (segmentLength < 2 || offset + segmentLength > view.byteLength)
            break;

        if (
            marker === 0xe1
            && segmentLength >= 8
            && view.getUint8(offset + 2) === 0x45
            && view.getUint8(offset + 3) === 0x78
            && view.getUint8(offset + 4) === 0x69
            && view.getUint8(offset + 5) === 0x66
            && view.getUint8(offset + 6) === 0x00
            && view.getUint8(offset + 7) === 0x00
        ) {
            const tiffStart = offset + 8;
            const segmentEnd = offset + segmentLength;

            if (tiffStart + 8 <= segmentEnd) {
                const byteOrder = view.getUint16(tiffStart, false);
                if (byteOrder === 0x4949 || byteOrder === 0x4d4d) {
                    const littleEndian = byteOrder === 0x4949;
                    if (view.getUint16(tiffStart + 2, littleEndian) === 0x002a) {
                        const ifdOffset = view.getUint32(tiffStart + 4, littleEndian);
                        const ifdStart = tiffStart + ifdOffset;

                        if (ifdStart >= tiffStart && ifdStart + 2 <= segmentEnd) {
                            const entryCount = view.getUint16(ifdStart, littleEndian);
                            for (let index = 0; index < entryCount; index++) {
                                const entryOffset = ifdStart + 2 + (index * 12);
                                if (entryOffset + 12 > segmentEnd)
                                    break;

                                const tag = view.getUint16(entryOffset, littleEndian);
                                if (tag !== 0x0112)
                                    continue;

                                const fieldType = view.getUint16(entryOffset + 2, littleEndian);
                                const count = view.getUint32(entryOffset + 4, littleEndian);
                                if (fieldType === 3 && count >= 1) {
                                    const orientation = view.getUint16(entryOffset + 8, littleEndian);
                                    return orientation >= 1 && orientation <= 8 ? orientation : 1;
                                }
                                return 1;
                            }
                        }
                    }
                }
            }
        }

        offset += segmentLength;
    }

    return 1;
};

/**
 * Upright size and EXIF orientation of an image pdf-lib can embed directly (JPEG/PNG),
 * read from the file header. Returns null for other formats or unreadable headers.
 */
export const readEmbeddableImageInfo = (
    bytes: Uint8Array
): { format: 'jpeg' | 'png'; width: number; height: number; orientation: number } | null => {
    const format = detectImageFormat(bytes);
    if (format === 'jpeg') {
        const stored = readJpegDimensions(bytes);
        if (!stored)
            return null;
        const orientation = readJpegExifOrientation(bytes);
        return { format, orientation, ...orientedSize(stored.width, stored.height, orientation) };
    }
    if (format === 'png') {
        const stored = readPngDimensions(bytes);
        return stored ? { format, orientation: 1, ...stored } : null;
    }
    return null;
};

export const applyAffine = (matrix: AffineMatrix, x: number, y: number): { x: number; y: number } => ({
    x: (matrix[0] * x) + (matrix[2] * y) + matrix[4],
    y: (matrix[1] * x) + (matrix[3] * y) + matrix[5],
});

/** Matrix that applies `first`, then `second`. */
export const composeAffine = (second: AffineMatrix, first: AffineMatrix): AffineMatrix => {
    const [a1, b1, c1, d1, e1, f1] = first;
    const [a2, b2, c2, d2, e2, f2] = second;
    return [
        (a2 * a1) + (c2 * b1),
        (b2 * a1) + (d2 * b1),
        (a2 * c1) + (c2 * d1),
        (b2 * c1) + (d2 * d1),
        (a2 * e1) + (c2 * f1) + e2,
        (b2 * e1) + (d2 * f1) + f2,
    ];
};

/**
 * Maps the PDF image unit square (stored pixels; first row at v = 1) onto the upright
 * unit square for each EXIF/TIFF orientation, including the mirrored ones (2, 4, 5, 7).
 */
const EXIF_UNIT_MATRICES: Record<number, AffineMatrix> = {
    1: [1, 0, 0, 1, 0, 0],
    2: [-1, 0, 0, 1, 1, 0],
    3: [-1, 0, 0, -1, 1, 1],
    4: [1, 0, 0, -1, 0, 1],
    5: [0, -1, -1, 0, 1, 1],
    6: [0, -1, 1, 0, 0, 1],
    7: [0, 1, 1, 0, 0, 0],
    8: [0, 1, -1, 0, 1, 0],
};

/** Clockwise user rotation of the upright unit square (y-up). */
const ROTATION_UNIT_MATRICES: Record<0 | 90 | 180 | 270, AffineMatrix> = {
    0: [1, 0, 0, 1, 0, 0],
    90: [0, -1, 1, 0, 0, 1],
    180: [-1, 0, 0, -1, 1, 1],
    270: [0, 1, -1, 0, 1, 0],
};

export const exifOrientationUnitMatrix = (orientation: number): AffineMatrix =>
    EXIF_UNIT_MATRICES[normalizeExifOrientation(orientation)];

/**
 * Full PDF matrix for drawing an image XObject (unit square) so that EXIF orientation
 * and the user's clockwise rotation are applied and the result fills `placement.box`.
 */
export const computeImageDrawMatrix = (
    placement: Pick<ImagePagePlacement, 'box' | 'rotation'>,
    exifOrientation = 1
): AffineMatrix => {
    const upright = exifOrientationUnitMatrix(exifOrientation);
    const rotated = composeAffine(ROTATION_UNIT_MATRICES[placement.rotation], upright);
    const { box } = placement;
    return composeAffine([box.width, 0, 0, box.height, box.x, box.y], rotated);
};

/**
 * Canvas (y-down, pixel units) transform that draws a stored image of `storedWidth` x
 * `storedHeight` upright onto a canvas of the oriented size.
 */
export const exifOrientationCanvasTransform = (
    orientation: number,
    storedWidth: number,
    storedHeight: number
): AffineMatrix => {
    const w = storedWidth;
    const h = storedHeight;
    switch (normalizeExifOrientation(orientation)) {
        case 2: return [-1, 0, 0, 1, w, 0];
        case 3: return [-1, 0, 0, -1, w, h];
        case 4: return [1, 0, 0, -1, 0, h];
        case 5: return [0, 1, 1, 0, 0, 0];
        case 6: return [0, 1, -1, 0, h, 0];
        case 7: return [0, -1, -1, 0, h, w];
        case 8: return [0, -1, 1, 0, 0, w];
        default: return [1, 0, 0, 1, 0, 0];
    }
};

export const computeImagePagePlacement = ({
    imageWidth,
    imageHeight,
    rotation,
    pageSize,
    orientation,
    margin,
    fitMode,
}: ImagePlacementInput): ImagePagePlacement => {
    if (
        !Number.isFinite(imageWidth)
        || !Number.isFinite(imageHeight)
        || imageWidth <= 0
        || imageHeight <= 0
    ) {
        throw new Error('Invalid image dimensions.');
    }

    const rot = normalizeImageRotation(rotation);
    const swapped = rot === 90 || rot === 270;
    const visW = swapped ? imageHeight : imageWidth;
    const visH = swapped ? imageWidth : imageHeight;
    const marginPt = MARGIN_PT[margin];

    let pageWidth: number;
    let pageHeight: number;
    let contentRect: ImageRect;

    if (pageSize === 'fit') {
        let contentW = visW * PX_TO_PT;
        let contentH = visH * PX_TO_PT;
        const shortest = Math.min(contentW, contentH);
        if (shortest < PDF_MIN_PAGE_DIMENSION_PT) {
            const upScale = PDF_MIN_PAGE_DIMENSION_PT / shortest;
            contentW *= upScale;
            contentH *= upScale;
        }
        const maxContent = PDF_MAX_PAGE_DIMENSION_PT - (marginPt * 2);
        if (contentW > maxContent || contentH > maxContent) {
            const capScale = Math.min(maxContent / contentW, maxContent / contentH);
            contentW *= capScale;
            contentH *= capScale;
        }
        pageWidth = Math.max(PDF_MIN_PAGE_DIMENSION_PT, contentW + (marginPt * 2));
        pageHeight = Math.max(PDF_MIN_PAGE_DIMENSION_PT, contentH + (marginPt * 2));
        contentRect = {
            x: (pageWidth - contentW) / 2,
            y: (pageHeight - contentH) / 2,
            width: contentW,
            height: contentH,
        };
    } else {
        const base = PAGE_SIZE_PT[pageSize];
        const isLandscape = orientation === 'landscape' || (orientation === 'auto' && visW > visH);
        pageWidth = isLandscape ? base.height : base.width;
        pageHeight = isLandscape ? base.width : base.height;
        contentRect = {
            x: marginPt,
            y: marginPt,
            width: pageWidth - (marginPt * 2),
            height: pageHeight - (marginPt * 2),
        };
    }

    const scale = pageSize === 'fit' || fitMode === 'contain'
        ? Math.min(contentRect.width / visW, contentRect.height / visH)
        : Math.max(contentRect.width / visW, contentRect.height / visH);

    const boxW = visW * scale;
    const boxH = visH * scale;
    const box: ImageRect = {
        x: contentRect.x + ((contentRect.width - boxW) / 2),
        y: contentRect.y + ((contentRect.height - boxH) / 2),
        width: boxW,
        height: boxH,
    };

    const needsClip = pageSize !== 'fit'
        && fitMode === 'cover'
        && (boxW > contentRect.width + 0.01 || boxH > contentRect.height + 0.01);

    return {
        pageWidth,
        pageHeight,
        contentRect,
        box,
        needsClip,
        rotation: rot,
    };
};

export const buildImagePdfFilename = (sourceName: string): string => {
    const base = sourceName.replace(/\\/g, '/').split('/').pop()?.trim() || 'image';
    const stem = base.replace(/\.[^.]+$/, '') || 'image';
    return `${stem}.pdf`;
};

export const dedupeFilenames = (names: string[]): string[] => {
    const used = new Set<string>();
    return names.map((rawName) => {
        const name = rawName || 'image.pdf';
        if (!used.has(name.toLowerCase())) {
            used.add(name.toLowerCase());
            return name;
        }

        const dotIndex = name.lastIndexOf('.');
        const stem = dotIndex > 0 ? name.slice(0, dotIndex) : name;
        const ext = dotIndex > 0 ? name.slice(dotIndex) : '';
        let suffix = 2;
        let candidate = `${stem}_${suffix}${ext}`;
        while (used.has(candidate.toLowerCase())) {
            suffix += 1;
            candidate = `${stem}_${suffix}${ext}`;
        }
        used.add(candidate.toLowerCase());
        return candidate;
    });
};

/** Numeric, case-insensitive name comparison so scan2 sorts before scan10. */
export const compareFileNames = (a: string, b: string): number =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
