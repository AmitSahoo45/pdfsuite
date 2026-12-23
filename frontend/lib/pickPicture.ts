import type { EditImageBytes } from '@/types/editOverlay';

export type Picture = EditImageBytes & { width: number; height: number; url: string };

/** Reads a picture for use on a PDF page. Anything but PNG and JPEG becomes a PNG. */
export const readPicture = async (file: Blob, { maxEdge = 3000, clearPaper = false } = {}): Promise<Picture> => {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const [width, height] = [Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale))];
    const plain = scale === 1 && !clearPaper && (file.type === 'image/png' || file.type === 'image/jpeg');
    let blob = file;
    // A JPEG can carry a turn in its data, which only drawing it again applies.
    if (!plain || file.type === 'image/jpeg') {
        const canvas = new OffscreenCanvas(width, height);
        const pen = canvas.getContext('2d')!;
        pen.drawImage(bitmap, 0, 0, width, height);
        if (clearPaper) {
            const image = pen.getImageData(0, 0, width, height);
            const { data } = image;
            for (let at = 0; at < data.length; at += 4) {
                const light = ((data[at] * 0.3) + (data[at + 1] * 0.59) + (data[at + 2] * 0.11));
                data[at + 3] = Math.min(data[at + 3], Math.max(0, Math.min(255, (205 - light) * 3)));
            }
            pen.putImageData(image, 0, 0);
        }
        blob = await canvas.convertToBlob(file.type === 'image/jpeg' && !clearPaper ? { type: 'image/jpeg', quality: 0.92 } : { type: 'image/png' });
    }
    bitmap.close();
    return { mime: blob.type as EditImageBytes['mime'], bytes: new Uint8Array(await blob.arrayBuffer()), width, height, url: URL.createObjectURL(blob) };
};
