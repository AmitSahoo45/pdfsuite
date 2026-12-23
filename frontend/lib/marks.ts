import type { PageNumberOptions, WatermarkOptions } from '@/service/operations/options';
import type { OverlayObject, PageLayout, TextOverlay } from '@/types/editOverlay';

/** Where watermarks and page numbers go. The tools and their live previews use the same code. */

/** Good enough to place a box; the engine measures the real width when it centres the text. */
const estimateTextWidth = (text: string, size: number, bold: boolean) => [...text].length * size * (bold ? 0.66 : 0.6);

export const watermarkOverlays = (options: WatermarkOptions, page: Pick<PageLayout, 'pageIndex' | 'width' | 'height'>): OverlayObject[] => {
    const isImage = options.kind === 'image' && options.image;
    let width: number;
    let height: number;
    if (isImage) {
        width = page.width * options.imageScale;
        height = width * (options.image!.height / options.image!.width);
    } else {
        width = estimateTextWidth(options.text, options.fontSize, options.bold);
        height = options.fontSize * 1.25;
    }

    const at = (centerX: number, centerY: number, id: string): OverlayObject => {
        const base = {
            id, pageIndex: page.pageIndex, rotation: options.rotation, opacity: options.opacity,
            x: centerX - (width / 2), y: centerY - (height / 2), width, height,
        };
        return isImage
            ? { ...base, kind: 'image', imageId: 'watermark' }
            : {
                ...base, kind: 'text', content: options.text, fontSize: options.fontSize, color: options.color,
                // Extra width keeps a wide line from wrapping; the text stays centred on the same point.
                align: 'center', bold: options.bold, x: centerX - width, width: width * 2,
            };
    };

    // Size of the turned box, so corner positions stay on the page.
    const angle = (options.rotation * Math.PI) / 180;
    const outerWidth = (Math.abs(Math.cos(angle)) * width) + (Math.abs(Math.sin(angle)) * height);
    const outerHeight = (Math.abs(Math.sin(angle)) * width) + (Math.abs(Math.cos(angle)) * height);

    if (options.placement === 'tile') {
        const stepX = Math.max(60, outerWidth * 1.25);
        const stepY = Math.max(60, outerHeight * 1.35);
        const marks: OverlayObject[] = [];
        for (let row = 0, y = stepY / 2; y - (outerHeight / 2) < page.height; row += 1, y += stepY) {
            for (let x = row % 2 ? 0 : stepX / 2; x - (outerWidth / 2) < page.width; x += stepX)
                marks.push(at(x, y, `mark-${page.pageIndex}-${marks.length}`));
        }
        return marks;
    }

    const margin = 24;
    const [vertical, horizontal] = options.position.split('-');
    const x = horizontal === 'left' ? margin + (outerWidth / 2) : horizontal === 'right' ? page.width - margin - (outerWidth / 2) : page.width / 2;
    const y = vertical === 'top' ? margin + (outerHeight / 2) : vertical === 'bottom' ? page.height - margin - (outerHeight / 2) : page.height / 2;
    return [at(x, y, `mark-${page.pageIndex}`)];
};

const ROMAN: [number, string][] = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
];

export const formatNumber = (value: number, style: PageNumberOptions['style']): string => {
    if (style === 'decimal' || value < 1) return String(value);
    let rest = value;
    let text = '';
    if (style === 'roman') {
        for (const [size, letters] of ROMAN) {
            while (rest >= size) {
                text += letters;
                rest -= size;
            }
        }
        return text;
    }
    while (rest > 0) {
        rest -= 1;
        text = String.fromCharCode(97 + (rest % 26)) + text;
        rest = Math.floor(rest / 26);
    }
    return text;
};

export const pageNumberText = (options: PageNumberOptions, order: number, count: number): string =>
    options.format
        .replaceAll('{n}', formatNumber(options.start + order, options.style))
        .replaceAll('{total}', formatNumber(options.start + count - 1, options.style));

/** Where one number goes on a page of the given displayed size. Shared with the live preview. */
export const pageNumberOverlay = (
    options: PageNumberOptions,
    page: { pageIndex: number; width: number; height: number },
    order: number,
    count: number,
): TextOverlay => {
    const [vertical, side] = options.position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right'];
    const swap = options.mirror && page.pageIndex % 2 === 1;
    const align = side === 'center' || !swap ? side : side === 'left' ? 'right' : 'left';
    const height = options.fontSize * 1.25;
    return {
        id: `number-${page.pageIndex}`,
        kind: 'text',
        pageIndex: page.pageIndex,
        rotation: 0,
        opacity: 1,
        x: options.margin,
        y: vertical === 'top' ? options.margin : page.height - options.margin - height,
        width: Math.max(20, page.width - (options.margin * 2)),
        height,
        content: pageNumberText(options, order, count),
        fontSize: options.fontSize,
        color: options.color,
        align,
        bold: options.bold,
    };
};
