import { expandRangesToPageIndices, parsePageRanges } from '@/lib/splitUtils';

/** Zero-based page indexes to "1-3, 7". */
export const pagesToRanges = (pages: Iterable<number>): string => {
    const sorted = [...new Set(pages)].sort((a, b) => a - b);
    const parts: string[] = [];
    for (let index = 0; index < sorted.length; index += 1) {
        const start = sorted[index];
        while (sorted[index + 1] === sorted[index] + 1) index += 1;
        parts.push(start === sorted[index] ? String(start + 1) : `${start + 1}-${sorted[index] + 1}`);
    }
    return parts.join(', ');
};

/** The pages a text names, or null when the text is not valid. Empty text gives `whenEmpty`. */
export const rangesToPages = (ranges: string, pageCount: number, whenEmpty: 'all' | 'none' = 'all'): Set<number> | null => {
    if (!ranges.trim()) return new Set(whenEmpty === 'all' ? Array.from({ length: pageCount }, (_, index) => index) : []);
    const parsed = parsePageRanges(ranges, pageCount);
    return parsed.ok ? new Set(expandRangesToPageIndices(parsed.ranges, { dedupe: true })) : null;
};
