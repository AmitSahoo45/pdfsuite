import { detectImageFormat, readJpegExifOrientation } from '@/lib/imageToPdfLayout';
import { IMAGE_TO_PDF_MAX_EDGE } from '@/types/imageToPdf';

export interface LoadedImagePreview {
    width: number;
    height: number;
    previewUrl: string;
}

export interface PreparedImageData {
    format: 'jpeg' | 'png';
    bytes: Uint8Array;
}

const loadHtmlImage = (src: string, fileName: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            const width = image.naturalWidth || image.width;
            const height = image.naturalHeight || image.height;
            if (width <= 0 || height <= 0) {
                reject(new Error(`Couldn't read ${fileName}. Is it a valid image?`));
                return;
            }
            resolve(image);
        };
        image.onerror = () => reject(new Error(`Couldn't read ${fileName}. Is it a valid image?`));
        image.src = src;
    });

export const loadImagePreviewAndSize = async (file: File): Promise<LoadedImagePreview> => {
    const previewUrl = URL.createObjectURL(file);
    try {
        const image = await loadHtmlImage(previewUrl, file.name);
        return {
            width: image.naturalWidth || image.width,
            height: image.naturalHeight || image.height,
            previewUrl,
        };
    } catch (error) {
        URL.revokeObjectURL(previewUrl);
        throw error;
    }
};

export const transcodeImageViaCanvas = async (
    file: File,
    targetMime: 'image/jpeg' | 'image/png'
): Promise<PreparedImageData> => {
    const objectUrl = URL.createObjectURL(file);
    try {
        const image = await loadHtmlImage(objectUrl, file.name);
        const sourceWidth = image.naturalWidth || image.width;
        const sourceHeight = image.naturalHeight || image.height;
        const longest = Math.max(sourceWidth, sourceHeight);
        const scale = longest > IMAGE_TO_PDF_MAX_EDGE ? IMAGE_TO_PDF_MAX_EDGE / longest : 1;
        const width = Math.max(1, Math.round(sourceWidth * scale));
        const height = Math.max(1, Math.round(sourceHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context)
            throw new Error(`Unable to process ${file.name}.`);

        if (targetMime === 'image/jpeg') {
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, width, height);
        }
        context.drawImage(image, 0, 0, width, height);

        const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
                (next) => {
                    if (!next)
                        reject(new Error(`Unable to convert ${file.name}.`));
                    else
                        resolve(next);
                },
                targetMime,
                targetMime === 'image/jpeg' ? 0.92 : undefined
            );
        });

        return {
            format: targetMime === 'image/jpeg' ? 'jpeg' : 'png',
            bytes: new Uint8Array(await blob.arrayBuffer()),
        };
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
};

export const prepareImageForPdf = async (file: File): Promise<PreparedImageData> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const format = detectImageFormat(bytes);

    if (format === 'png')
        return { format: 'png', bytes };

    if (format === 'jpeg') {
        if (readJpegExifOrientation(bytes) === 1)
            return { format: 'jpeg', bytes };
        return transcodeImageViaCanvas(file, 'image/jpeg');
    }

    const targetMime: 'image/jpeg' | 'image/png' = file.type === 'image/bmp'
        ? 'image/jpeg'
        : 'image/png';
    return transcodeImageViaCanvas(file, targetMime);
};
