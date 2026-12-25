import { PDFDocument, PDFName } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { pixelAt } from './operations/helpers';

const BLUE = [0, 0, 255];
const RED = [255, 0, 0];
const WHITE = [255, 255, 255];
const LEFT = '0 0 100 100 re f';
const RIGHT = '100 0 100 100 re f';

interface Mask {
    kind: 'Alpha' | 'Luminosity';
    /** Draws the mask. */
    draw: string;
    /** Turns the values of the mask into others. */
    change?: string;
    /** Colour behind the mask. */
    behind?: number[];
    /** The mask ends here. */
    box?: number[];
}

/** A page of 200 by 100. `content` can use the masks as /M0, /M1 and so on. */
const masked = async (masks: Mask[], content: string): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 100]);
    const { context } = doc;
    masks.forEach(({ kind, draw, change, behind, box = [0, 0, 200, 100] }, at) => {
        const G = context.register(context.stream(draw, { Type: 'XObject', Subtype: 'Form', BBox: box, Group: { S: 'Transparency', CS: 'DeviceRGB', I: true } }));
        const TR = change && context.register(context.stream(change, { FunctionType: 4, Domain: [0, 1], Range: [0, 1] }));
        page.node.setExtGState(PDFName.of(`M${at}`), context.register(context.obj({ SMask: { Type: 'Mask', S: kind, G, ...(TR ? { TR } : {}), ...(behind ? { BC: behind } : {}) } })));
    });
    page.node.set(PDFName.of('Contents'), context.register(context.stream(content)));
    return doc.save();
};

const halves = async (pdf: Uint8Array) => [await pixelAt(pdf, 0.25, 0.5), await pixelAt(pdf, 0.75, 0.5)];

const ALL_BLUE = '/M0 gs 0 0 1 rg 0 0 200 100 re f';

describe('pages with masks', () => {
    it('show only what lies under the light part of a mask', async () => {
        expect(await halves(await masked([{ kind: 'Luminosity', draw: `1 g ${LEFT} 0 g ${RIGHT}` }], ALL_BLUE))).toEqual([BLUE, WHITE]);
    });

    it('show it faintly where the mask is grey', async () => {
        const [[red, green, blue]] = await halves(await masked([{ kind: 'Luminosity', draw: `.5 g ${LEFT}` }], ALL_BLUE));
        expect(blue).toBe(255);
        for (const value of [red, green]) expect(Math.abs(value - 127)).toBeLessThan(3);
    });

    // Chrome writes icons and coloured letters this way: first nothing through an inverted mask, then the shape.
    it('follow a mask that is turned around', async () => {
        const around = '{1 exch sub}';
        expect(await halves(await masked([{ kind: 'Alpha', draw: `0 g ${LEFT}`, change: around }], ALL_BLUE))).toEqual([WHITE, BLUE]);
        expect(await halves(await masked([{ kind: 'Luminosity', draw: `1 g ${LEFT} 0 g ${RIGHT}`, change: around }], ALL_BLUE))).toEqual([WHITE, BLUE]);
    });

    it('count the colour behind a mask', async () => {
        expect(await halves(await masked([{ kind: 'Luminosity', draw: `0 g ${LEFT}`, behind: [1, 1, 1] }], ALL_BLUE))).toEqual([WHITE, BLUE]);
    });

    it('hide what lies beside a mask, unless it is turned around', async () => {
        const small = { kind: 'Luminosity' as const, draw: `1 g ${LEFT}`, box: [0, 0, 100, 100] };
        expect(await halves(await masked([small], ALL_BLUE))).toEqual([BLUE, WHITE]);
        expect(await halves(await masked([small], '/M0 gs 0 0 1 rg 120 0 80 100 re f'))).toEqual([WHITE, WHITE]);
        expect(await halves(await masked([{ ...small, change: '{1 exch sub}' }], ALL_BLUE))).toEqual([WHITE, BLUE]);
    });

    it('show each part of a mask that is used bit by bit', async () => {
        const pdf = await masked([{ kind: 'Luminosity', draw: `0 g ${LEFT}`, behind: [1, 1, 1] }], '/M0 gs 0 0 1 rg 0 0 120 100 re f 90 0 40 100 re f 130 0 70 50 re f');
        expect(await halves(pdf)).toEqual([WHITE, BLUE]);
        expect(await pixelAt(pdf, 0.55, 0.5)).toEqual(BLUE);
    });

    it('keep several masks apart', async () => {
        const pdf = await masked(
            [{ kind: 'Luminosity', draw: `1 g ${LEFT}` }, { kind: 'Luminosity', draw: `1 g ${RIGHT}` }],
            '0 0 1 rg q /M0 gs 0 0 200 50 re f 0 50 200 50 re f Q 1 0 0 rg q /M1 gs 0 0 200 100 re f Q',
        );
        expect(await halves(pdf)).toEqual([BLUE, RED]);
        expect(await pixelAt(pdf, 0.25, 0.1)).toEqual(BLUE);
    });
});
