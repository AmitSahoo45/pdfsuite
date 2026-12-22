import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { flattenEditedPdf } from '@/service/pdfEditService';
import type { TextOverlay } from '@/types/editOverlay';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pagesFromRange, pdfOutput, readBytes } from './shared';

export type NumberPosition = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';

export interface PageNumberOptions {
    position: NumberPosition;
    /** Swap left and right on even pages, for double-sided printing. */
    mirror: boolean;
    /** Text with {n} for the number and {total} for the last number. */
    format: string;
    style: 'decimal' | 'roman' | 'letters';
    start: number;
    /** Pages that get a number; empty means all. */
    ranges: string;
    fontSize: number;
    bold: boolean;
    color: string;
    /** Distance from the page edge in points. */
    margin: number;
}

export const DEFAULT_PAGE_NUMBER_OPTIONS: PageNumberOptions = {
    position: 'bottom-center', mirror: false, format: '{n}', style: 'decimal', start: 1, ranges: '',
    fontSize: 11, bold: false, color: '#000000', margin: 28,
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

export const run: Operation<PageNumberOptions> = (files, options, context) =>
    eachFile(files, context, 'Numbering', async (file, _index, report) => {
        const sourceBytes = await readBytes(file);
        const pageLayouts = pageLayoutsOf(await loadUnprotectedPdf(sourceBytes));
        const chosen = pagesFromRange(options.ranges, pageLayouts.length);
        const { bytes } = await flattenEditedPdf({
            sourceBytes,
            pageLayouts,
            images: {},
            overlays: chosen.map((page, order) => pageNumberOverlay(options, pageLayouts[page], order, chosen.length)),
            originalFilename: file.name,
            signal: context.signal,
            onProgress: ({ completed, total }) => report(completed / total),
        });
        return pdfOutput(file.name, 'numbered', bytes);
    });
