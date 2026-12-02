import { describe, expect, it } from 'vitest';

import {
    createViewportTransform,
    pdfToViewport,
    rotateAround,
    viewportRectToPdfDraw,
    viewportToPdf,
} from '@/lib/editCoords';
import type { PageLayout } from '@/types/editOverlay';

const letter: PageLayout = {
    pageIndex: 0,
    width: 612,
    height: 792,
    rotation: 0,
    viewBox: [0, 0, 612, 792],
    userUnit: 1,
};

const round = (value: number): number => {
    const next = Math.round(value * 1000) / 1000;
    return Object.is(next, -0) ? 0 : next;
};

describe('editCoords', () => {
    it('maps viewport to pdf for unrotated letter pages', () => {
        const topLeft = viewportToPdf(letter, 0, 0);
        const bottomLeft = viewportToPdf(letter, 0, 792);
        const bottomRight = viewportToPdf(letter, 612, 792);

        expect(round(topLeft.x)).toBe(0);
        expect(round(topLeft.y)).toBe(792);
        expect(round(bottomLeft.x)).toBe(0);
        expect(round(bottomLeft.y)).toBe(0);
        expect(round(bottomRight.x)).toBe(612);
        expect(round(bottomRight.y)).toBe(0);
    });

    it('round-trips viewport and pdf points', () => {
        const original = { x: 120.5, y: 640.25 };
        const pdf = viewportToPdf(letter, original.x, original.y);
        const back = pdfToViewport(letter, pdf.x, pdf.y);
        expect(round(back.x)).toBe(round(original.x));
        expect(round(back.y)).toBe(round(original.y));
    });

    it('swaps viewport dimensions for 90 degree page rotation', () => {
        const rotated: PageLayout = {
            ...letter,
            rotation: 90,
            width: 792,
            height: 612,
        };
        const viewport = createViewportTransform(rotated);
        expect(round(viewport.width)).toBe(792);
        expect(round(viewport.height)).toBe(612);

        const pdf = viewportToPdf(rotated, 0, 0);
        const back = pdfToViewport(rotated, pdf.x, pdf.y);
        expect(round(back.x)).toBe(0);
        expect(round(back.y)).toBe(0);
    });

    it('round-trips 180 and 270 rotations', () => {
        for (const rotation of [180, 270] as const) {
            const layout: PageLayout = {
                ...letter,
                rotation,
                width: rotation === 180 ? 612 : 792,
                height: rotation === 180 ? 792 : 612,
            };
            const pdf = viewportToPdf(layout, 40, 80);
            const back = pdfToViewport(layout, pdf.x, pdf.y);
            expect(round(back.x)).toBe(40);
            expect(round(back.y)).toBe(80);
        }
    });

    it('converts crop-box viewports', () => {
        const cropped: PageLayout = {
            pageIndex: 0,
            rotation: 0,
            viewBox: [50, 40, 562, 752],
            userUnit: 1,
            width: 512,
            height: 712,
        };
        const topLeft = viewportToPdf(cropped, 0, 0);
        expect(round(topLeft.x)).toBe(50);
        expect(round(topLeft.y)).toBe(752);
        const back = pdfToViewport(cropped, 50, 40);
        expect(round(back.x)).toBe(0);
        expect(round(back.y)).toBe(712);
    });

    it('converts a viewport rect into a pdf-lib draw box', () => {
        const draw = viewportRectToPdfDraw(letter, {
            x: 100,
            y: 100,
            width: 200,
            height: 50,
            rotation: 0,
        });
        expect(round(draw.width)).toBe(200);
        expect(round(draw.height)).toBe(50);
        expect(round(draw.x)).toBe(100);
        expect(round(draw.y)).toBe(642);
        expect(round(draw.rotateDeg)).toBe(0);
    });

    it('rotates overlay points around the box center', () => {
        const rotated = rotateAround({ x: 0, y: 0 }, { x: 10, y: 0 }, 90);
        expect(round(rotated.x)).toBe(10);
        expect(round(rotated.y)).toBe(-10);
    });
});
