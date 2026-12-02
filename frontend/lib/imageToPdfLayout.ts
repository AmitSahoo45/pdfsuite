import {
    MARGIN_PT,
    PAGE_SIZE_PT,
    PDF_MAX_PAGE_DIMENSION_PT,
    PX_TO_PT,
    type ImageFitMode,
    type ImagePageMargin,
    type ImagePageOrientation,
    type ImagePageSize,
} from '@/types/imageToPdf';

export interface ImagePlacementInput {
    imageWidth: number;
    imageHeight: number;
    rotation: number;
    pageSize: ImagePageSize;
    orientation: ImagePageOrientation;
    margin: ImagePageMargin;
    fitMode: ImageFitMode;
}

export interface ImagePagePlacement {
    pageWidth: number;
    pageHeight: number;
    contentRect: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    draw: {
        x: number;
        y: number;
        width: number;
        height: number;
        rotateDeg: number;
    };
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

export const detectImageFormat = (bytes: Uint8Array): 'jpeg' | 'png' | 'other' => {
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

    return 'other';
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

    if (pageSize === 'fit') {
        let contentW = visW * PX_TO_PT;
        let contentH = visH * PX_TO_PT;
        const maxContent = Math.max(1, PDF_MAX_PAGE_DIMENSION_PT - (marginPt * 2));
        if (contentW > maxContent || contentH > maxContent) {
            const capScale = Math.min(maxContent / contentW, maxContent / contentH);
            contentW *= capScale;
            contentH *= capScale;
        }
        pageWidth = contentW + (marginPt * 2);
        pageHeight = contentH + (marginPt * 2);
    } else {
        const base = PAGE_SIZE_PT[pageSize];
        const isLandscape = orientation === 'landscape' || (orientation === 'auto' && visW > visH);
        pageWidth = isLandscape ? base.height : base.width;
        pageHeight = isLandscape ? base.width : base.height;
    }

    const contentRect = {
        x: marginPt,
        y: marginPt,
        width: Math.max(1, pageWidth - (marginPt * 2)),
        height: Math.max(1, pageHeight - (marginPt * 2)),
    };

    const scale = pageSize === 'fit' || fitMode === 'contain'
        ? Math.min(contentRect.width / visW, contentRect.height / visH)
        : Math.max(contentRect.width / visW, contentRect.height / visH);

    const boxW = visW * scale;
    const boxH = visH * scale;
    const boxX = contentRect.x + ((contentRect.width - boxW) / 2);
    const boxY = contentRect.y + ((contentRect.height - boxH) / 2);

    let draw: ImagePagePlacement['draw'];
    if (rot === 90) {
        draw = {
            x: boxX,
            y: boxY + boxH,
            width: boxH,
            height: boxW,
            rotateDeg: -90,
        };
    } else if (rot === 180) {
        draw = {
            x: boxX + boxW,
            y: boxY + boxH,
            width: boxW,
            height: boxH,
            rotateDeg: 180,
        };
    } else if (rot === 270) {
        draw = {
            x: boxX + boxW,
            y: boxY,
            width: boxH,
            height: boxW,
            rotateDeg: 90,
        };
    } else {
        draw = {
            x: boxX,
            y: boxY,
            width: boxW,
            height: boxH,
            rotateDeg: 0,
        };
    }

    const needsClip = pageSize !== 'fit'
        && fitMode === 'cover'
        && (boxW > contentRect.width + 0.01 || boxH > contentRect.height + 0.01);

    return {
        pageWidth,
        pageHeight,
        contentRect,
        draw,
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
