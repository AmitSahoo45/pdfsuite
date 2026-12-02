import { EDIT_MAX_IMAGE_EDGE, type EditImageBytes } from '@/types/editOverlay';

export interface PreparedEditImage extends EditImageBytes {
    width: number;
    height: number;
}

const loadHtmlImage = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Unable to read that image.'));
        image.src = src;
    });

const canvasToBytes = async (
    canvas: HTMLCanvasElement,
    mime: 'image/png' | 'image/jpeg'
): Promise<Uint8Array> => {
    const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
            (next) => {
                if (!next)
                    reject(new Error('Unable to process that image.'));
                else
                    resolve(next);
            },
            mime,
            mime === 'image/jpeg' ? 0.92 : undefined
        );
    });
    return new Uint8Array(await blob.arrayBuffer());
};

export const prepareEditImage = async (file: File): Promise<PreparedEditImage> => {
    const objectUrl = URL.createObjectURL(file);
    try {
        const image = await loadHtmlImage(objectUrl);
        const longest = Math.max(image.width, image.height);
        const scale = longest > EDIT_MAX_IMAGE_EDGE ? EDIT_MAX_IMAGE_EDGE / longest : 1;
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context)
            throw new Error('Unable to process that image.');
        context.drawImage(image, 0, 0, width, height);

        const preferJpeg = file.type === 'image/jpeg' || file.type === 'image/jpg';
        const mime: 'image/png' | 'image/jpeg' = preferJpeg ? 'image/jpeg' : 'image/png';
        const bytes = await canvasToBytes(canvas, mime);
        return { mime, bytes, width, height };
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
};
