import { runsInNode } from './engineAssets';

/** A canvas that works on the page, in a worker and in Node tests. */
export type AnyCanvas = OffscreenCanvas;
export type AnyContext = OffscreenCanvasRenderingContext2D;

/** Safari gives up on larger canvases without an error. */
export const MAX_CANVAS_PIXELS = 16_777_216;

let nodeCanvas: { createCanvas: (w: number, h: number) => unknown; loadImage: (data: Uint8Array) => Promise<unknown> } | null = null;

export const prepareCanvas = async (): Promise<void> => {
    if (runsInNode && !nodeCanvas)
        nodeCanvas = await import(/* webpackIgnore: true */ '@napi-rs/canvas') as unknown as typeof nodeCanvas;
};

export const createCanvas = (width: number, height: number): AnyCanvas => {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (nodeCanvas) return nodeCanvas.createCanvas(w, h) as AnyCanvas;
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    throw new Error('This browser is too old for this tool. Update it and try again.');
};

/** Drawn by the processor: all of it is read again, to save it or to show it, and on the graphics card a few scans take gigabytes. */
export const get2d = (canvas: AnyCanvas): AnyContext => {
    const context = canvas.getContext('2d', { willReadFrequently: true }) as AnyContext | null;
    if (!context) throw new Error('The browser ran out of memory for this page. Close other tabs and try again.');
    return context;
};

export type ImageFormat = 'image/jpeg' | 'image/png' | 'image/webp';

export const encodeCanvas = async (canvas: AnyCanvas, type: ImageFormat, quality?: number): Promise<Uint8Array> => {
    if (nodeCanvas) {
        const encoded = await (canvas as unknown as { encode: (t: string, q?: number) => Promise<Uint8Array> })
            .encode(type.slice(6), quality === undefined ? undefined : Math.round(quality * 100));
        return new Uint8Array(encoded);
    }
    const blob = await canvas.convertToBlob({ type, quality });
    // Safari quietly writes PNG when it cannot encode WebP.
    if (blob.type !== type) throw new Error('This browser cannot save that image format. Choose JPG or PNG.');
    return new Uint8Array(await blob.arrayBuffer());
};

export const decodeImage = async (bytes: Uint8Array, type?: string): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> => {
    if (nodeCanvas) {
        const image = await nodeCanvas.loadImage(bytes) as { width: number; height: number };
        return { source: image as unknown as CanvasImageSource, width: image.width, height: image.height, close: () => { } };
    }
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type }));
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
};

/** Frees the pixels right away instead of waiting for garbage collection. */
export const releaseCanvas = (canvas: AnyCanvas): void => {
    canvas.width = 1;
    canvas.height = 1;
};
