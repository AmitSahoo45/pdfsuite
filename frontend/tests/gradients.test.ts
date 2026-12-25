import { pathToFileURL } from 'node:url';

import { PDFDocument, PDFName } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';

import { ENGINES } from '@/lib/engineAssets';
import { loadPdfjs } from '@/lib/pdfjs';

import { pixelAt } from './operations/helpers';

const RED = [255, 0, 0];
const YELLOW = [255, 255, 0];
const WHITE = [255, 255, 255];
/** Red and yellow stripes, as Chrome writes a `repeating-linear-gradient`. */
const STRIPES = '{pop dup truncate sub dup 0 le {1 add} if dup 0 le {pop 1 0 0 0} if dup dup 0 gt exch 1 le and { dup .5 le { 0 sub pop 1 0 0 }{ .5 sub pop 1 1 0 } ifelse 0} if 0 gt {1 1 0} if }';

/** A page of 200 by 100 with a gradient that a function describes. `more` goes into the gradient. */
const page = async (domain: number[], matrix: number[], content = '/Pattern cs /P0 scn 0 0 200 100 re f', more = {}): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const sheet = doc.addPage([200, 100]);
    const { context } = doc;
    const Function = context.register(context.stream(STRIPES, { FunctionType: 4, Domain: domain, Range: [0, 1, 0, 1, 0, 1] }));
    const Shading = context.obj({ ShadingType: 1, ColorSpace: 'DeviceRGB', Domain: domain, Function, ...more });
    const P0 = context.register(context.obj({ Type: 'Pattern', PatternType: 2, Matrix: matrix, Shading }));
    sheet.node.set(PDFName.of('Resources'), context.obj({ Pattern: { P0 }, Shading: { S0: Shading } }));
    sheet.node.set(PDFName.of('Contents'), context.register(context.stream(content)));
    return doc.save();
};

// The file that browsers get, which scripts/vendor.mjs changed. Other tests run with the one of the package.
beforeAll(async () => {
    const { GlobalWorkerOptions } = await loadPdfjs();
    GlobalWorkerOptions.workerSrc = pathToFileURL(`public${ENGINES.pdfjs}/pdf.worker.min.mjs`).href;
});

describe('gradients that a function describes', () => {
    it('have their own colours, not the pink of pdf.js', async () => {
        const pdf = await page([0, 5, 0, 1], [40, 0, 0, 100, 0, 0]);
        for (const stripe of [0, 1, 2, 3, 4]) {
            expect(await pixelAt(pdf, (stripe + 0.25) / 5, 0.5)).toEqual(RED);
            expect(await pixelAt(pdf, (stripe + 0.75) / 5, 0.5)).toEqual(YELLOW);
        }
    });

    it('stay inside of their area', async () => {
        const half = await page([0, 1, 0, 1], [100, 0, 0, 100, 0, 0]);
        expect([await pixelAt(half, 0.1, 0.5), await pixelAt(half, 0.4, 0.5), await pixelAt(half, 0.75, 0.5)]).toEqual([RED, YELLOW, WHITE]);
    });

    it('change their colour where the function does', async () => {
        const pdf = await page([0, 5, 0, 1], [40, 0, 0, 100, 0, 0]);
        // Three pixels before and after an edge: the canvas of Node softens the ones next to it.
        for (const [at, color] of [[77.5, YELLOW], [82.5, RED], [97.5, RED], [102.5, YELLOW]] as const) expect(await pixelAt(pdf, at / 200, 0.5)).toEqual(color);
    });

    it('can be painted without a pattern', async () => {
        const pdf = await page([0, 1, 0, 1], [1, 0, 0, 1, 0, 0], '100 0 0 100 0 0 cm /S0 sh');
        expect([await pixelAt(pdf, 0.1, 0.5), await pixelAt(pdf, 0.4, 0.5), await pixelAt(pdf, 0.75, 0.5)]).toEqual([RED, YELLOW, WHITE]);
    });

    it('can be turned', async () => {
        const pdf = await page([0, 1, 0, 1], [1, 0, 0, 1, 0, 0], '/S0 sh', { Matrix: [0, 100, 200, 0, 0, 0] });
        // The first stripe is at the bottom now.
        expect([await pixelAt(pdf, 0.5, 0.75), await pixelAt(pdf, 0.5, 0.25)]).toEqual([RED, YELLOW]);

        const diamond = await page([0, 1, 0, 1], [1, 0, 0, 1, 0, 0], undefined, { Matrix: [50, 50, -50, 50, 100, 0], Background: [0, 0, 1] });
        expect([await pixelAt(diamond, 0.5, 0.8), await pixelAt(diamond, 0.65, 0.4), await pixelAt(diamond, 0.27, 0.9)]).toEqual([RED, YELLOW, [0, 0, 255]]);
    });
});
