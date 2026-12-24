import { readChosen } from '@/lib/chosenFile';
import {
    downscaleRgba,
    fitToPixelBudget,
    fitWithinEdge,
    hasTransparency,
    orientRgba,
    readTiffOrientation,
    readTiffSize,
    selectTiffPageIndices,
    type RgbaImage,
} from '@/lib/imageRaster';
import {
    detectImageFormat,
    orientedSize,
    readEmbeddableImageInfo,
    readJpegExifOrientation,
} from '@/lib/imageToPdfLayout';
import {
    IMAGE_TO_PDF_JPEG_QUALITY,
    IMAGE_TO_PDF_THUMBNAIL_EDGE,
    type PreparedPdfPage,
} from '@/types/imageToPdf';

/** Browser-only helpers: decoding, canvas rasterizing and thumbnails. Pure math lives in imageRaster. */

export interface LoadedImagePreview {
    /** Upright size of the first page, in px (same numbers the PDF layout uses). */
    width: number;
    height: number;
    /** Number of PDF pages this file produces (TIFF can hold several). */
    pages: number;
    /** Small blob: thumbnail of the first page. */
    previewUrl: string;
    mimeType: string;
}

export interface PreparedImageFile {
    /** Yields one page at a time so only one decoded page is in memory. */
    pages: AsyncIterable<PreparedPdfPage>;
    /** Re-rasterizes through the browser when pdf-lib rejects the original JPEG/PNG bytes. */
    fallback?: () => Promise<PreparedPdfPage>;
}

const readErrorMessage = (fileName: string) => (/\.hei[cf]$/i.test(fileName)
    ? `This browser cannot open HEIC photos such as ${fileName}. Use Safari, or save the photo as JPG first.`
    : `Couldn't read ${fileName}. Is it a valid image?`);

const MIME_BY_FORMAT = {
    jpeg: 'image/jpeg',
    png: 'image/png',
    tiff: 'image/tiff',
} as const;

const loadHtmlImage = (src: string, fileName: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
        const image = new Image();
        image.decoding = 'async';
        image.onload = () => {
            const width = image.naturalWidth || image.width;
            const height = image.naturalHeight || image.height;
            if (width <= 0 || height <= 0) {
                reject(new Error(readErrorMessage(fileName)));
                return;
            }
            resolve(image);
        };
        image.onerror = () => reject(new Error(readErrorMessage(fileName)));
        image.src = src;
    });

/** Decodes with <img>, which applies EXIF orientation, and always releases the object URL. */
const withDecodedImage = async <T>(
    file: File,
    consume: (image: HTMLImageElement | ImageBitmap, width: number, height: number) => Promise<T>
): Promise<T> => {
    if (typeof document === 'undefined') {
        // Workers have no <img>; bitmaps apply the EXIF orientation the same way.
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
            .catch(() => { throw new Error(readErrorMessage(file.name)); });
        try {
            return await consume(bitmap, bitmap.width, bitmap.height);
        } finally {
            bitmap.close();
        }
    }

    const objectUrl = URL.createObjectURL(file);
    let image: HTMLImageElement | null = null;
    try {
        image = await loadHtmlImage(objectUrl, file.name);
        return await consume(
            image,
            image.naturalWidth || image.width,
            image.naturalHeight || image.height
        );
    } finally {
        if (image)
            image.src = '';
        URL.revokeObjectURL(objectUrl);
    }
};

type PageCanvas = HTMLCanvasElement | OffscreenCanvas;

const createCanvas = (width: number, height: number, fileName: string) => {
    const canvas: PageCanvas = typeof document === 'undefined'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
    if (!context) {
        releaseCanvas(canvas);
        throw new Error(`Unable to process ${fileName}. The image may be too large for this browser.`);
    }
    return { canvas, context };
};

/** Shrinks the backing store at once; iOS Safari counts live canvas memory against a small cap. */
const releaseCanvas = (canvas: PageCanvas) => {
    canvas.width = 0;
    canvas.height = 0;
};

const canvasToBlob = (
    canvas: PageCanvas,
    mime: 'image/jpeg' | 'image/png',
    quality: number | undefined,
    fileName: string
): Promise<Blob> =>
    'convertToBlob' in canvas ? canvas.convertToBlob({ type: mime, quality }) : new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (blob)
                resolve(blob);
            else
                reject(new Error(`Unable to convert ${fileName}.`));
        }, mime, quality);
    });

/** JPEG q0.92 for opaque pixels, PNG only when real transparency exists. */
const encodeCanvasForPdf = async (
    canvas: PageCanvas,
    transparent: boolean,
    fileName: string
): Promise<Pick<PreparedPdfPage, 'format' | 'bytes'>> => {
    const blob = transparent
        ? await canvasToBlob(canvas, 'image/png', undefined, fileName)
        : await canvasToBlob(canvas, 'image/jpeg', IMAGE_TO_PDF_JPEG_QUALITY, fileName);
    return {
        format: transparent ? 'png' : 'jpeg',
        bytes: new Uint8Array(await blob.arrayBuffer()),
    };
};

const rgbaToCanvas = (image: RgbaImage, fileName: string) => {
    const { canvas, context } = createCanvas(image.width, image.height, fileName);
    context.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
    return canvas;
};

/** Rasterizes anything the browser can decode, within the iOS canvas pixel budget. */
export const rasterizeWithBrowser = (file: File): Promise<PreparedPdfPage> =>
    withDecodedImage(file, async (image, width, height) => {
        const target = fitToPixelBudget(width, height);
        const { canvas, context } = createCanvas(target.width, target.height, file.name);
        try {
            context.drawImage(image, 0, 0, target.width, target.height);
            const pixels = context.getImageData(0, 0, target.width, target.height).data;
            const encoded = await encodeCanvasForPdf(canvas, hasTransparency(pixels), file.name);
            return {
                ...encoded,
                orientation: 1,
                layoutWidth: width,
                layoutHeight: height,
            };
        } finally {
            releaseCanvas(canvas);
        }
    });

type UtifModule = typeof import('utif2');
type UtifIfd = ReturnType<UtifModule['decode']>[number];

const loadUtif = async (): Promise<UtifModule> => {
    const loaded = await import('utif2') as UtifModule & { default?: UtifModule };
    return typeof loaded.decode === 'function' ? loaded : (loaded.default as UtifModule);
};

interface DecodedTiff {
    utif: UtifModule;
    buffer: ArrayBuffer;
    pages: UtifIfd[];
}

const decodeTiff = async (buffer: ArrayBuffer, fileName: string): Promise<DecodedTiff> => {
    const utif = await loadUtif();
    let ifds: UtifIfd[];
    try {
        ifds = utif.decode(buffer);
    } catch {
        throw new Error(readErrorMessage(fileName));
    }
    const pages = selectTiffPageIndices(ifds as Array<Record<string, unknown>>).map((index) => ifds[index]);
    if (pages.length === 0)
        throw new Error(readErrorMessage(fileName));
    return { utif, buffer, pages };
};

/** Decodes one TIFF page to upright RGBA (tag 274 applied), scaled down by `fit` when needed. */
const decodeTiffPage = (
    tiff: DecodedTiff,
    ifd: UtifIfd,
    fit: (width: number, height: number) => { width: number; height: number },
    fileName: string
): { image: RgbaImage; layoutWidth: number; layoutHeight: number } => {
    let rgba: Uint8Array;
    try {
        tiff.utif.decodeImage(tiff.buffer, ifd);
        rgba = tiff.utif.toRGBA8(ifd);
    } catch {
        throw new Error(readErrorMessage(fileName));
    } finally {
        ifd.data = new Uint8Array(0);
    }

    const declared = readTiffSize(ifd as Record<string, unknown>);
    const width = ifd.width || declared.width;
    const height = ifd.height || declared.height;
    if (width <= 0 || height <= 0 || rgba.length < width * height * 4)
        throw new Error(readErrorMessage(fileName));
    if (rgba.length > width * height * 4)
        rgba = rgba.subarray(0, width * height * 4);

    const target = fit(width, height);
    const scaled = target.width < width || target.height < height
        ? downscaleRgba(rgba, width, height, target.width, target.height)
        : rgba;
    const orientation = readTiffOrientation(ifd as Record<string, unknown>);
    const upright = orientedSize(width, height, orientation);
    return {
        image: orientRgba(scaled, target.width, target.height, orientation),
        layoutWidth: upright.width,
        layoutHeight: upright.height,
    };
};

async function* tiffPagesForPdf(tiff: DecodedTiff, fileName: string): AsyncGenerator<PreparedPdfPage> {
    for (const ifd of tiff.pages) {
        const page = decodeTiffPage(tiff, ifd, (w, h) => fitToPixelBudget(w, h), fileName);
        const canvas = rgbaToCanvas(page.image, fileName);
        try {
            const encoded = await encodeCanvasForPdf(canvas, hasTransparency(page.image.data), fileName);
            yield {
                ...encoded,
                orientation: 1,
                layoutWidth: page.layoutWidth,
                layoutHeight: page.layoutHeight,
            };
        } finally {
            releaseCanvas(canvas);
        }
    }
}

async function* singlePage(page: PreparedPdfPage | (() => Promise<PreparedPdfPage>)): AsyncGenerator<PreparedPdfPage> {
    yield typeof page === 'function' ? await page() : page;
}

/**
 * JPEG and PNG pass through untouched (full resolution, no re-encode; EXIF orientation is
 * applied by the PDF matrix). TIFF pages and formats pdf-lib cannot embed are rasterized.
 */
export const prepareImageFileForPdf = async (file: File): Promise<PreparedImageFile> => {
    const buffer = await readChosen(file);
    const bytes = new Uint8Array(buffer);
    const format = detectImageFormat(bytes);

    if (format === 'tiff') {
        const tiff = await decodeTiff(buffer, file.name);
        return { pages: tiffPagesForPdf(tiff, file.name) };
    }

    if (format === 'jpeg' || format === 'png') {
        // If the header size can't be read, the service falls back to pdf-lib's parsed size.
        const info = readEmbeddableImageInfo(bytes);
        return {
            pages: singlePage({
                format,
                bytes,
                orientation: info?.orientation ?? (format === 'jpeg' ? readJpegExifOrientation(bytes) : 1),
                layoutWidth: info?.width,
                layoutHeight: info?.height,
            }),
            fallback: () => rasterizeWithBrowser(file),
        };
    }

    return { pages: singlePage(() => rasterizeWithBrowser(file)) };
};

const thumbnailFromCanvas = async (canvas: PageCanvas, transparent: boolean, fileName: string) => {
    const blob = transparent
        ? await canvasToBlob(canvas, 'image/png', undefined, fileName)
        : await canvasToBlob(canvas, 'image/jpeg', 0.85, fileName);
    return URL.createObjectURL(blob);
};

/** Reads size/page count and builds a small first-page thumbnail (never the full-res file). */
export const loadImagePreview = async (file: File): Promise<LoadedImagePreview> => {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const format = detectImageFormat(bytes);

    if (format === 'tiff') {
        const tiff = await decodeTiff(buffer, file.name);
        const first = decodeTiffPage(
            tiff,
            tiff.pages[0],
            (w, h) => fitWithinEdge(w, h, IMAGE_TO_PDF_THUMBNAIL_EDGE),
            file.name
        );
        const canvas = rgbaToCanvas(first.image, file.name);
        try {
            return {
                width: first.layoutWidth,
                height: first.layoutHeight,
                pages: tiff.pages.length,
                previewUrl: await thumbnailFromCanvas(canvas, hasTransparency(first.image.data), file.name),
                mimeType: MIME_BY_FORMAT.tiff,
            };
        } finally {
            releaseCanvas(canvas);
        }
    }

    const info = readEmbeddableImageInfo(bytes);
    return withDecodedImage(file, async (image, naturalWidth, naturalHeight) => {
        const thumb = fitWithinEdge(naturalWidth, naturalHeight, IMAGE_TO_PDF_THUMBNAIL_EDGE);
        const { canvas, context } = createCanvas(thumb.width, thumb.height, file.name);
        try {
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, thumb.width, thumb.height);
            context.drawImage(image, 0, 0, thumb.width, thumb.height);
            return {
                width: info?.width ?? naturalWidth,
                height: info?.height ?? naturalHeight,
                pages: 1,
                previewUrl: await thumbnailFromCanvas(canvas, false, file.name),
                mimeType: format === 'other' ? (file.type || 'image/*') : MIME_BY_FORMAT[format],
            };
        } finally {
            releaseCanvas(canvas);
        }
    });
};
