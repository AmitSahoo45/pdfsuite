import { createCanvas, get2d, releaseCanvas, type AnyCanvas, type AnyContext } from './canvas';

/**
 * A mask in a PDF says how strongly the things under it show. Shadows, icons and letters with a gradient are made with
 * masks. pdf.js applies them with SVG filters, which do not exist in a worker, in Node and for canvases in Safari: there,
 * a letter became a box. With the two classes at the end, pdf.js gets the strength from the pixels of the mask.
 */

interface Change {
    /** By how light a pixel of the mask is, otherwise by how opaque. */
    byLight: boolean;
    /** Other values for the 256 strengths. */
    map?: Uint8Array | null;
}

/** A part of a mask, as opaque as the mask is strong. */
interface Part {
    canvas: AnyCanvas;
    x: number;
    y: number;
    width: number;
    height: number;
}

/** pdf.js applies a mask again after every line of text, so the largest part that was worked out is kept. */
const kept = new WeakMap<AnyCanvas, Part>();

const forget = (mask: AnyCanvas): void => {
    const part = kept.get(mask);
    if (part) releaseCanvas(part.canvas);
    kept.delete(mask);
};

const strengthOf = (mask: AnyCanvas, { byLight, map }: Change, x: number, y: number, width: number, height: number): Part => {
    const known = kept.get(mask);
    if (known && x >= known.x && y >= known.y && x + width <= known.x + known.width && y + height <= known.y + known.height) return known;
    const canvas = createCanvas(width, height);
    const context = get2d(canvas);
    context.drawImage(mask, -x, -y);
    const image = context.getImageData(0, 0, width, height);
    // A page at 300 dpi has 9 million pixels, so this reads and writes all four values of one at once.
    const pixels = new Uint32Array(image.data.buffer);
    for (let at = 0; at < pixels.length; at += 1) {
        const pixel = pixels[at];
        const light = byLight ? (77 * (pixel & 255) + 151 * (pixel >>> 8 & 255) + 28 * (pixel >>> 16 & 255) + 128) >>> 8 : 255;
        const strength = Math.round(light * (pixel >>> 24) / 255);
        pixels[at] = (map ? map[strength] : strength) << 24;
    }
    context.putImageData(image, 0, 0);
    const part = { canvas, x, y, width, height };
    if (!known || width * height >= known.width * known.height) {
        forget(mask);
        kept.set(mask, part);
    }
    return part;
};

/** pdf.js sets `filter` right before it draws a mask, and draws masks in their own size. */
const withMasks = (context: AnyContext): AnyContext => {
    let change: Change | null = null;
    const draw = context.drawImage.bind(context) as (image: CanvasImageSource, ...place: number[]) => void;
    Object.defineProperty(context, 'filter', { get: () => 'none', set: (value: Change | string) => { change = typeof value === 'string' ? null : value; } });
    context.drawImage = (image: CanvasImageSource, ...place: number[]) => {
        if (!change) return draw(image, ...place);
        const now = change;
        change = null;
        const mask = image as AnyCanvas;
        const [x, y, width, height, toX, toY] = place;
        // Beside the mask, the strength is that of nothing. Unless the mask is turned around, nothing shows there.
        const [left, top, right, bottom] = now.map?.[0]
            ? [x, y, x + width, y + height]
            : [Math.max(x, 0), Math.max(y, 0), Math.min(x + width, mask.width), Math.min(y + height, mask.height)];
        if (right <= left || bottom <= top) return context.clearRect(toX, toY, width, height);
        const part = strengthOf(mask, now, left, top, right - left, bottom - top);
        draw(part.canvas, left - part.x, top - part.y, right - left, bottom - top, toX + left - x, toY + top - y, right - left, bottom - top);
        if (kept.get(mask) !== part) releaseCanvas(part.canvas);
    };
    return context;
};

interface Target {
    canvas: AnyCanvas | null;
    context: AnyContext | null;
}

export class MaskCanvasFactory {
    create(width: number, height: number): Target {
        const canvas = createCanvas(width, height);
        return { canvas, context: withMasks(get2d(canvas)) };
    }

    /** Also empties the canvas, for the next mask. */
    reset({ canvas }: Target, width: number, height: number): void {
        if (!canvas) return;
        forget(canvas);
        canvas.width = width;
        canvas.height = height;
    }

    destroy(target: Target): void {
        if (target.canvas) {
            forget(target.canvas);
            target.canvas.width = 0;
            target.canvas.height = 0;
        }
        target.canvas = null;
        target.context = null;
    }
}

export class MaskFilterFactory {
    addAlphaFilter(map: Uint8Array): Change { return { byLight: false, map }; }
    addLuminosityFilter(map?: Uint8Array | null): Change { return { byLight: true, map }; }
    /** The others change colours for print shops, and for a high contrast that this site does not use. */
    addFilter(): string { return 'none'; }
    addHCMFilter(): string { return 'none'; }
    addHighlightHCMFilter(): string { return 'none'; }
    destroy(): void { }
}
