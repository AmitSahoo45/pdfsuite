import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import * as crop from '@/service/operations/crop';
import * as merge from '@/service/operations/merge';
import * as organize from '@/service/operations/organize';
import * as pageNumbers from '@/service/operations/page-numbers';
import * as rotate from '@/service/operations/rotate';
import * as split from '@/service/operations/split';
import * as watermark from '@/service/operations/watermark';
import { openPdfjs } from '@/lib/pdfjs';

import { asFile, makePdf, only, quiet, textOf } from './helpers';

describe('merge', () => {
    it('joins in order and adds one bookmark per file', async () => {
        const { outputs } = await merge.run(
            [asFile(await makePdf(['A1', 'A2']), 'first.pdf'), asFile(await makePdf(['B1']), 'second.pdf')],
            merge.DEFAULT_MERGE_OPTIONS, quiet,
        );
        expect(await textOf(only(outputs))).toEqual(['A1', 'A2', 'B1']);
        const doc = await openPdfjs(only(outputs));
        const outline = await doc.getOutline();
        expect(outline.map((item) => item.title)).toEqual(['first', 'second']);
        expect(await doc.getPageIndex((outline[1].dest as { num: number; gen: number }[])[0])).toBe(2);
    });
});

describe('split', () => {
    it('makes one file per range', async () => {
        const { outputs } = await split.run([asFile(await makePdf(['1', '2', '3', '4']))], { ...split.DEFAULT_SPLIT_OPTIONS, ranges: '1-2, 4' }, quiet);
        expect(await Promise.all(outputs.map(({ bytes }) => textOf(bytes)))).toEqual([['1', '2'], ['4']]);
    });

    it('keeps each part under the size limit', async () => {
        const source = await makePdf(Array.from({ length: 40 }, (_, index) => `Page ${index}`));
        const limit = 4 / 1024;
        const { outputs } = await split.run([asFile(source)], { ...split.DEFAULT_SPLIT_OPTIONS, mode: 'size', maxMegabytes: limit }, quiet);
        expect(outputs.length).toBeGreaterThan(1);
        for (const { bytes } of outputs) expect(bytes.length).toBeLessThanOrEqual(limit * 1024 * 1024);
        const pages = (await Promise.all(outputs.map(({ bytes }) => textOf(bytes)))).flat();
        expect(pages).toHaveLength(40);
    });
});

describe('organize', () => {
    it('reorders, repeats, turns and adds empty pages from several files', async () => {
        const { outputs } = await organize.run(
            [asFile(await makePdf(['A1', 'A2'])), asFile(await makePdf(['B1']))],
            { pages: [{ file: 1, page: 0, rotation: 90 }, { file: null, page: 0, rotation: 0 }, { file: 0, page: 1, rotation: 0 }, { file: 0, page: 1, rotation: 0 }] },
            quiet,
        );
        expect(await textOf(only(outputs))).toEqual(['B1', '', 'A2', 'A2']);
        expect((await PDFDocument.load(only(outputs))).getPage(0).getRotation().angle).toBe(90);
    });
});

describe('rotate', () => {
    it('adds to the rotation the page already has', async () => {
        const { outputs } = await rotate.run([asFile(await makePdf(['x', 'y'], { rotate: 270 }))], { angle: 180, which: 'range', ranges: '2' }, quiet);
        const pages = (await PDFDocument.load(only(outputs))).getPages();
        expect(pages.map((page) => page.getRotation().angle)).toEqual([270, 90]);
    });

    it('keeps the turns made by hand, and turns the other pages by the settings', async () => {
        const source = await makePdf(['1', '2', '3', '4']);
        const anglesOf = async (options: Partial<rotate.RotateOptions>) => {
            const { outputs } = await rotate.run([asFile(source)], { ...rotate.DEFAULT_ROTATE_OPTIONS, pages: { 0: { 1: 270, 2: 0 } }, ...options }, quiet);
            return (await PDFDocument.load(only(outputs))).getPages().map((page) => page.getRotation().angle);
        };
        expect(await anglesOf({})).toEqual([90, 270, 0, 90]);
        expect(await anglesOf({ angle: 180 })).toEqual([180, 270, 0, 180]);
        // All pages are upright, so only the turn by hand is left.
        expect(await anglesOf({ which: 'landscape' })).toEqual([0, 270, 0, 0]);
        // A page that is taken out of the range is not turned at all.
        expect(await anglesOf({ which: 'range', ranges: '1, 3-4' })).toEqual([90, 0, 0, 90]);
    });
});

describe('crop', () => {
    it.each([0, 90, 180, 270])('keeps the chosen part of a page turned by %i', async (angle) => {
        const source = await makePdf(['x'], { rotate: angle });
        const { outputs } = await crop.run([asFile(source)], { area: { x: 0.1, y: 0.2, width: 0.5, height: 0.25 }, ranges: '' }, quiet);
        const before = (await (await openPdfjs(source)).getPage(1)).getViewport({ scale: 1 });
        const after = (await (await openPdfjs(only(outputs))).getPage(1)).getViewport({ scale: 1 });
        expect(after.width).toBeCloseTo(before.width * 0.5, 1);
        expect(after.height).toBeCloseTo(before.height * 0.25, 1);
        // The top left corner of the crop maps back to the same point of the page.
        const [x, y] = after.convertToPdfPoint(0, 0);
        const [wantX, wantY] = before.convertToPdfPoint(before.width * 0.1, before.height * 0.2);
        expect(x).toBeCloseTo(wantX, 1);
        expect(y).toBeCloseTo(wantY, 1);
    });
});

describe('page numbers', () => {
    it('numbers the chosen pages in the chosen style', async () => {
        const { outputs } = await pageNumbers.run(
            [asFile(await makePdf(['a', 'b', 'c']))],
            { ...pageNumbers.DEFAULT_PAGE_NUMBER_OPTIONS, format: 'Page {n} of {total}', start: 5, ranges: '2-3' }, quiet,
        );
        expect(await textOf(only(outputs))).toEqual(['a', 'b Page 5 of 6', 'c Page 6 of 6']);
    });

    it('writes roman numbers and letters', () => {
        expect([4, 9, 1994].map((value) => pageNumbers.formatNumber(value, 'roman'))).toEqual(['iv', 'ix', 'mcmxciv']);
        expect([1, 26, 27].map((value) => pageNumbers.formatNumber(value, 'letters'))).toEqual(['a', 'z', 'aa']);
    });

    it('sits at the bottom of a page that is turned', async () => {
        const { outputs } = await pageNumbers.run([asFile(await makePdf(['x'], { rotate: 90 }))], { ...pageNumbers.DEFAULT_PAGE_NUMBER_OPTIONS, format: 'N{n}' }, quiet);
        const page = await (await openPdfjs(only(outputs))).getPage(1);
        const viewport = page.getViewport({ scale: 1 });
        const item = (await page.getTextContent()).items.find((entry) => 'str' in entry && entry.str === 'N1') as { transform: number[] };
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        expect(x / viewport.width).toBeCloseTo(0.5, 1);
        expect(y / viewport.height).toBeGreaterThan(0.88);
    });
});

describe('watermark', () => {
    it('marks every page, over and under the content', async () => {
        for (const layer of ['over', 'under'] as const) {
            const { outputs } = await watermark.run([asFile(await makePdf(['one', 'two']))], { ...watermark.DEFAULT_WATERMARK_OPTIONS, layer, text: 'SECRET' }, quiet);
            const pages = await textOf(only(outputs));
            expect(pages.every((text) => text.includes('SECRET'))).toBe(true);
            expect(pages[0].startsWith('SECRET')).toBe(layer === 'under');
        }
    });

    it('repeats across the page when tiled', async () => {
        const { outputs } = await watermark.run([asFile(await makePdf(['one']))], { ...watermark.DEFAULT_WATERMARK_OPTIONS, placement: 'tile', text: 'TILE', fontSize: 24 }, quiet);
        expect((await textOf(only(outputs)))[0].match(/TILE/g)!.length).toBeGreaterThan(4);
    });
});
