import { describe, expect, it } from 'vitest';

import { functionGradient } from '@/lib/functionGradient.mjs';

type Color = [number, number, number];
type Area = [left: number, right: number, top: number, bottom: number];

const mix = (from: Color, to: Color, part: number): Color => [0, 1, 2].map((at) => from[at] + (to[at] - from[at]) * part) as Color;
const RED: Color = [255, 0, 0];
const YELLOW: Color = [255, 255, 0];
const BLUE: Color = [0, 0, 255];
/** Part of a whole turn, as the functions of Chrome count it. */
const turn = (x: number, y: number) => (Math.atan2(y, x) / (2 * Math.PI) + 1) % 1;
const part = (value: number) => value - Math.floor(value);
const clamp = (value: number) => Math.min(Math.max(value, 0), 1);

type Gradient = ReturnType<typeof functionGradient>;

/** Colour of the gradient at a point. */
const drawn = (gradient: Gradient, x: number, y: number): Color | null => {
    if (gradient.type !== 'mesh') {
        const { type, line: [start, end], stops } = gradient;
        const place = ((type === 'axial' ? x : Math.hypot(x, y)) - start) / (end - start);
        const next = stops.findIndex(([at]) => at > place);
        const [[from, before], [to, after]] = [stops[next - 1], stops[next]];
        return mix(before as Color, after as Color, (place - from) / (to - from));
    }
    // The last triangle that covers it is on top.
    const { points, colors } = gradient;
    for (let at = points.length - 6; at >= 0; at -= 6) {
        const [ax, ay, bx, by, cx, cy] = points.slice(at, at + 6);
        const size = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if (!size) continue;
        const b = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / size;
        const c = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / size;
        if (b < -1e-9 || c < -1e-9 || b + c > 1 + 1e-9) continue;
        const from = at / 2 * 3;
        return [0, 1, 2].map((channel) => colors[from + channel] * (1 - b - c) + colors[from + 3 + channel] * b + colors[from + 6 + channel] * c) as Color;
    }
    return null;
};

/** Compares many points of the area with the function itself, but none closer to a sharp edge than a hair. */
const check = (type: Gradient['type'], colorAt: (x: number, y: number) => Color, area: Area, simple = true) => {
    let asked = 0;
    const gradient = functionGradient((x: number, y: number) => { asked += 1; return colorAt(x, y).map(Math.round) as Color; }, area, simple);
    expect(gradient.type).toBe(type);
    const [left, right, top, bottom] = area;
    const hair = Math.max(right - left, bottom - top) / 1500;
    let compared = 0;
    for (let at = 0; at < 400; at += 1) {
        const [x, y] = [left + part(at * 0.7548776662) * (right - left), top + part(at * 0.5698402909) * (bottom - top)];
        const wanted = colorAt(x, y);
        const near = [[-hair, 0], [hair, 0], [0, -hair], [0, hair]].map(([dx, dy]) => colorAt(x + dx, y + dy));
        if (near.some((color) => color.some((value, channel) => Math.abs(value - wanted[channel]) > 20))) continue;
        compared += 1;
        const color = drawn(gradient, x, y);
        expect(color, `nothing at ${x}, ${y}`).not.toBeNull();
        for (const channel of [0, 1, 2]) expect(Math.abs(color![channel] - wanted[channel]), `${x}, ${y}: ${color} instead of ${wanted}`).toBeLessThan(4);
    }
    expect(compared).toBeGreaterThan(200);
    // One question takes pdf.js about 20 microseconds.
    expect(asked).toBeLessThan(5000);
    if (gradient.type === 'mesh') expect(Math.min(...gradient.points)).toBeGreaterThanOrEqual(Math.min(left, top) - 1e-6);
    else {
        // Chrome refuses a gradient with a place outside of these.
        const places = gradient.stops.map(([at]) => at);
        expect([places[0], places.at(-1)]).toEqual([0, 1]);
        places.forEach((at, index) => { if (index) expect(at).toBeGreaterThan(places[index - 1]); });
    }
    return gradient;
};

// The areas are those of a page that Chrome wrote.
describe('gradients that a function describes', () => {
    it('are a line of colours when they run in one direction', () => {
        const gradient = check('axial', (x) => mix(RED, BLUE, clamp(x)), [-2.57, 16.14, -11.04, 2.2]);
        // Where the colour changes evenly, two stops are enough.
        expect(gradient.type !== 'mesh' && gradient.stops.length).toBeLessThan(8);
    });

    it('keep stripes sharp', () => {
        const gradient = check('axial', (x) => (part(x) < 0.5 ? RED : YELLOW), [-9.63, 60.5, -15, 34.7]);
        for (const at of [0, 0.5, 7, 7.5, 41]) {
            const [before, after] = [drawn(gradient, at - 0.002, 3)!, drawn(gradient, at + 0.002, 3)!];
            expect(Math.abs(before[1] - after[1])).toBe(255);
        }
    });

    it('may start or end right beside a sharp edge', () => {
        for (const [left, right] of [[0, 4], [0, 4.0000002], [-0.0000002, 4], [0.4999999, 3.5000001], [-0.001, 4.001]]) check('axial', (x) => (part(x) < 0.5 ? RED : YELLOW), [left, right, 0, 1]);
    });

    it('keep thin lines', () => {
        const gradient = check('axial', (x) => (part(x) > 0.95 ? BLUE : YELLOW), [0, 40, 0, 30]);
        for (let line = 0; line < 40; line += 1) expect(drawn(gradient, line + 0.975, 11)).toEqual(BLUE);
    });

    it('are a line of colours when they run away from a centre', () => {
        check('radial', (x, y) => mix(RED, BLUE, clamp(Math.hypot(x, y))), [-6.11, 6.37, -4.34, 22.1]);
        check('radial', (x, y) => (part(Math.hypot(x, y)) < 0.5 ? RED : YELLOW), [-44.1, 5.54, -17.3, 88]);
    });

    it('can have their centre outside of the page', () => {
        check('radial', (x, y) => mix(RED, BLUE, clamp(Math.hypot(x, y) / 9)), [3, 9, 2, 7]);
        check('mesh', (x, y) => mix(RED, BLUE, turn(x, y)), [30, 90, -20, 70]);
    });

    it('are triangles when they run around the clock', () => {
        check('mesh', (x, y) => (turn(x, y) < 0.5 ? mix(RED, YELLOW, turn(x, y) * 2) : mix(YELLOW, BLUE, turn(x, y) * 2 - 1)), [-938.56, 184.1, -495, 299.7]);
        // Slices of a chart, and rings that show how much is done.
        for (const share of [0.03, 0.3, 0.5, 0.7, 0.85, 0.96]) check('mesh', (x, y) => (turn(x, y) < share ? RED : BLUE), [-100, 100, -100, 100]);
        check('mesh', (x, y) => (Math.abs(turn(x, y) - 0.9) < 0.05 ? RED : BLUE), [-100, 100, -100, 100]);
    });

    it('are triangles when they do anything else, or when their place is not simple', () => {
        check('mesh', (x, y) => mix(RED, BLUE, clamp(x * y)), [0, 1, 0, 1]);
        check('mesh', (x) => mix(RED, BLUE, clamp(x)), [0, 1, 0, 1], false);
        check('mesh', (x, y) => mix(RED, BLUE, clamp(Math.hypot(x, y))), [-1, 1, -1, 1], false);
    });

    // The cards of a web page often have the same gradient, each at a place of its own.
    it('are quick when the same function was drawn before', () => {
        const known = {};
        const draw = (area: Area) => {
            let asked = 0;
            const gradient = functionGradient((x: number) => { asked += 1; return x < 0.5 ? RED : YELLOW; }, area, true, known);
            return { asked, colors: [drawn(gradient, 0.25, 0), drawn(gradient, 0.75, 0)] };
        };
        const [first, second] = [draw([-0.001, 1.002, -0.5, 0.5]), draw([-0.002, 1.001, -0.5, 0.5])];
        expect(first.asked).toBeGreaterThan(1000);
        expect(second.asked).toBeLessThan(200);
        expect([first.colors, second.colors]).toEqual([[RED, YELLOW], [RED, YELLOW]]);
    });

    it('do not take over colours from a part where a function looks different', () => {
        const known = {};
        const wedge = (x: number, y: number) => (Math.abs(turn(x, y) * 2 * Math.PI - 5.8) < 0.25 ? BLUE : RED);
        // Beside the wedge everything has one colour, as in a gradient that runs in one direction.
        expect(functionGradient(wedge, [5.5, 6, 5, 6], true, known).type).toBe('axial');
        const gradient = functionGradient(wedge, [-6, 6, -6, 6], true, known);
        expect(gradient.type).toBe('mesh');
        for (const [angle, color] of [[5.5, RED], [5.8, BLUE], [6.1, RED]] as const) expect(drawn(gradient, 3 * Math.cos(angle), 3 * Math.sin(angle))).toEqual(color);
    });

    it('do nothing for an empty area', () => {
        expect(functionGradient(() => RED, [1, 1, 0, 5], true)).toEqual({ type: 'mesh', points: [], colors: [] });
    });
});
