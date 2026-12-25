/**
 * pdf.js cannot draw gradients that a function describes point by point, and paints them pink. Chrome writes see-through,
 * conic and repeating gradients that way. This finds out how one runs, in a form that pdf.js can draw: as a line of
 * colours when it runs in one direction or away from a centre, and as triangles, three points each, when it does not.
 *
 * pdf.js takes 20 microseconds to work out one colour, and seconds for a page full of points. But the colours of such a
 * gradient depend on one thing only: how far to the right a point lies, how far from the centre, or at which angle.
 *
 * `simple` says that nothing else moves or cuts the gradient, which only triangles can follow. `known` keeps the colours
 * for the next gradient with the same function.
 * scripts/vendor.mjs writes this into the worker of pdf.js, so it cannot use anything from outside.
 *
 * @param {(x: number, y: number) => number[]} colorAt
 * @param {number[]} area
 * @param {boolean} simple
 * @param {Record<string, Map<number, number[]>>} known
 * @returns {{ type: 'axial' | 'radial', line: number[], stops: [place: number, color: number[]][] } | { type: 'mesh', points: number[], colors: number[] }}
 */
export const functionGradient = (colorAt, [left, right, top, bottom], simple, known = {}) => {
    const points = [];
    const colors = [];
    const mesh = { type: 'mesh', points, colors };
    if (right <= left || bottom <= top) return mesh;

    const TURN = 2 * Math.PI;
    const apart = (one, other) => Math.max(...one.map((level, at) => Math.abs(level - other[at])));
    const mix = (from, to, part) => from.map((value, at) => value + (to[at] - value) * part);
    const around = (angle, distance) => [Math.cos(angle) * distance, Math.sin(angle) * distance];
    const paint = (shape) => {
        for (let at = 2; at < shape.length; at += 1) for (const [x, y, color] of [shape[0], shape[at - 1], shape[at]]) {
            points.push(x, y);
            colors.push(...color);
        }
    };
    /** Further from the centre than every corner. */
    const outside = 1.1 * Math.max(...[left, right].flatMap((x) => [top, bottom].map((y) => Math.hypot(x, y))));

    /** What the colours can depend on: the values it can have, the one of a point, and a point for each. */
    const WAYS = [
        { type: 'axial', line: [left, right], valueOf: (x) => x, pointOf: (value) => [value, 0] },
        { type: 'radial', line: [0, outside], valueOf: (x, y) => Math.hypot(x, y), pointOf: (value) => [value, 0] },
        { type: 'mesh', line: [0, TURN], valueOf: (x, y) => (Math.atan2(y, x) + TURN) % TURN, pointOf: (value) => around(value, 1) },
    ];

    /** All values with their colours where these start to change in another way. A sharp edge is two of them, `hair` apart: not every canvas keeps the order of two colours at the same place. */
    const stopsOf = ({ type, line: [start, end], pointOf }, hair) => {
        const before = known[type] ??= new Map();
        const colorOf = (value) => {
            if (!before.has(value)) before.set(value, colorAt(...pointOf(value)));
            return before.get(value);
        };
        // A power of two, so that whole numbers, where many gradients start again, are among the values. None is close to an end.
        const step = 2 ** Math.ceil(Math.log2((end - start) / 2048));
        const values = [start];
        for (let value = Math.ceil(start / step + 0.5) * step; value < end - step / 2; value += step) values.push(value);
        const all = [];
        for (const value of [...values, end]) {
            const next = [value, colorOf(value)];
            let [low, high] = [all.at(-1), next];
            if (low && apart(low[1], high[1]) > 8) {
                for (let round = 0; round < 6; round += 1) {
                    const middle = (low[0] + high[0]) / 2;
                    const color = colorOf(middle);
                    if (apart(low[1], color) > apart(color, high[1])) high = [middle, color]; else low = [middle, color];
                }
                if (apart(low[1], high[1]) > 8) all.push(...(low === all.at(-1) ? [] : [low]), [low[0] + hair, high[1]]);
            }
            all.push(next);
        }

        const stops = [all[0]];
        for (let first = 0; first < all.length - 1;) {
            const [from, color] = all[first];
            let last = first;
            let [slowest, fastest] = [color.map(() => -Infinity), color.map(() => Infinity)];
            while (last < all.length - 1) {
                const [value, next] = all[last + 1];
                const speed = (extra) => next.map((level, channel) => (level + extra - color[channel]) / (value - from));
                if (speed(0).some((now, channel) => now < slowest[channel] || now > fastest[channel])) break;
                slowest = speed(-1.5).map((now, channel) => Math.max(now, slowest[channel]));
                fastest = speed(1.5).map((now, channel) => Math.min(now, fastest[channel]));
                last += 1;
            }
            stops.push(all[last]);
            first = last;
        }
        return stops;
    };

    /** Points all over the area. A way is right when it gives nearly all of them their colour; one may lie on a sharp edge. */
    const probes = Array.from({ length: 128 }, (_, at) => {
        const [x, y] = [left + (right - left) * ((at + 0.5) * 0.7548776662 % 1), top + (bottom - top) * ((at + 0.5) * 0.5698402909 % 1)];
        return { x, y, color: colorAt(x, y) };
    });
    const fits = (some, most, colorOf) => some.filter(({ x, y, color }) => apart(color, colorOf(x, y)) > 6).length <= most;

    for (const way of WAYS) {
        const { type, line, valueOf, pointOf } = way;
        // A few points show most wrong ways, before all of the colours are worked out.
        if ((!simple && type !== 'mesh') || !fits(probes.slice(0, 16), 1, (x, y) => colorAt(...pointOf(valueOf(x, y))))) continue;
        const [start, end] = line;
        const hair = (end - start) * 1e-6;
        const stops = stopsOf(way, hair);
        if (!fits(probes, 3, (x, y) => {
            const value = valueOf(x, y);
            const next = Math.max(stops.findIndex(([place]) => place > value), 1);
            const [[from, color], [to, final]] = [stops[next - 1], stops[next]];
            return mix(color, final, (value - from) / (to - from));
        })) continue;
        if (type !== 'mesh') return { type, line, stops: stops.map(([value, color]) => [(value - start) / (end - start), color]) };

        /** Cuts off what lies outside of the area. Every corner has a place and a colour. */
        const cut = (shape) => [[0, 1, left], [0, -1, right], [1, 1, top], [1, -1, bottom]].reduce((corners, [axis, sign, limit]) => corners.flatMap((corner, at) => {
            const last = corners.at(at - 1);
            const [there, here] = [last, corner].map((one) => (one[axis] - limit) * sign);
            const part = there / (there - here);
            const crossing = there < 0 !== here < 0 ? [[...mix(last.slice(0, 2), corner, part), mix(last[2], corner[2], part)]] : [];
            return here < 0 ? crossing : [...crossing, corner];
        }), shape);
        for (let at = 1; at < stops.length; at += 1) {
            const [[from, color], [to, final]] = [stops[at - 1], stops[at]];
            // The corner in the centre has one colour for all angles, so the colour may only change a little in one triangle.
            const count = Math.ceil(Math.max((to - from) / 0.1, to - from > 2 * hair ? apart(color, final) / 3 : 0));
            for (let piece = 0; piece < count; piece += 1) {
                const corner = (part) => [...around(from + (to - from) * part, outside), mix(color, final, part)];
                paint(cut([[0, 0, mix(color, final, (piece + 0.5) / count)], corner(piece / count), corner((piece + 1) / count)]));
            }
        }
        return mesh;
    }

    const COUNT = 64;
    const rows = Array.from({ length: COUNT + 1 }, (_, row) => Array.from({ length: COUNT + 1 }, (_, column) => {
        const [x, y] = [left + (right - left) * column / COUNT, top + (bottom - top) * row / COUNT];
        return [x, y, colorAt(x, y)];
    }));
    for (let row = 0; row < COUNT; row += 1) for (let column = 0; column < COUNT; column += 1)
        paint([rows[row][column], rows[row][column + 1], rows[row + 1][column + 1], rows[row + 1][column]]);
    return mesh;
};
