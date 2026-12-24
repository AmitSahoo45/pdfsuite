import { describe, expect, it } from 'vitest';

import { boxAfter, middleSpot } from '@/lib/boxes';

describe('middleSpot', () => {
    it('puts the first box in the middle', () => {
        expect(middleSpot([], 0.4, 0.05)).toEqual({ x: 0.3, y: 0.475, width: 0.4, height: 0.05 });
    });

    it('does not hide the box that is there already', () => {
        const first = middleSpot([], 0.4, 0.05);
        const second = middleSpot([first], 0.4, 0.05);
        const third = middleSpot([first, second], 0.4, 0.05);
        expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
        expect(third.y).toBeGreaterThanOrEqual(second.y + second.height);
        expect(third.y + third.height).toBeLessThanOrEqual(1);
    });

    it('sees a box of another size, and none that is beside it', () => {
        const list = { x: 0.36, y: 0.48, width: 0.28, height: 0.07 };
        expect(middleSpot([list], 0.03, 0.02).y).toBeGreaterThanOrEqual(0.55);
        expect(middleSpot([{ x: 0, y: 0.4, width: 0.2, height: 0.2 }], 0.4, 0.05).y).toBe(0.475);
    });

    it('stays in the middle of a page without a free place', () => {
        expect(middleSpot([{ x: 0, y: 0, width: 1, height: 1 }], 0.4, 0.05).y).toBe(0.475);
    });
});

describe('boxAfter', () => {
    const boxes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

    it('goes to the next box, and back from the last one', () => {
        expect(boxAfter(boxes, 'a')).toBe('b');
        expect(boxAfter(boxes, 'c')).toBe('b');
    });

    it('has nowhere to go when the only box is taken out', () => {
        expect(boxAfter([{ id: 'a' }], 'a')).toBeUndefined();
    });
});
