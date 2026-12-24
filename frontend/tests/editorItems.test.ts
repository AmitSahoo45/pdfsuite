import { describe, expect, it } from 'vitest';

import { overlayInMiddle } from '@/components/edit/drawOverlay';
import { EMPTY_EDITOR, add, addPicture, change, keep, nudge, onEveryPage, resize, stagger, takeBack, undo, write, type EditorState } from '@/components/tool/tools/editorState';
import { getOverlayBounds, handleArea, onPageOf, overlayHelp, overlayLabel, overlayName, resizeOverlay, withWidth } from '@/lib/editOverlayUtils';
import type { ArrowOverlay, ImageOverlay, InkOverlay, RectOverlay, TextOverlay } from '@/types/editOverlay';

const base = { pageIndex: 0, rotation: 0, opacity: 1 };
const picture: ImageOverlay = { ...base, id: 'picture', kind: 'image', x: 100, y: 100, width: 120, height: 60, imageId: 'image' };
const rect: RectOverlay = { ...base, id: 'rect', kind: 'rect', x: 10, y: 20, width: 100, height: 40, stroke: '#000000', fill: null, strokeWidth: 2 };
const arrow: ArrowOverlay = { ...base, id: 'arrow', kind: 'arrow', x1: 10, y1: 10, x2: 50, y2: 30, stroke: '#000000', strokeWidth: 2 };
const ink: InkOverlay = { ...base, id: 'ink', kind: 'ink', points: [{ x: 1, y: 1 }, { x: 5, y: 5 }], stroke: '#000000', strokeWidth: 2 };
const text: TextOverlay = { ...base, id: 'text', kind: 'text', x: 0, y: 0, width: 160, height: 36, content: 'Paid\nin full', fontSize: 16, color: '#000000', align: 'left', bold: false };

describe('names of items', () => {
    it('calls only a signature a signature', () => {
        expect(overlayName(picture)).toBe('Picture');
        expect(overlayName({ ...picture, signature: true })).toBe('Signature');
        expect(overlayLabel({ ...picture, signature: true })).toMatch(/^Signature\. .*Alt and arrow keys change its size, Delete removes it\.$/);
    });

    it('says what a text says, on one line and not all of a long one', () => {
        expect(overlayLabel(text)).toMatch(/^Text: Paid in full\. Enter changes it, /);
        expect(overlayLabel({ ...text, content: 'a'.repeat(90) })).toContain(`${'a'.repeat(60)}...`);
        expect(overlayLabel({ ...text, content: ' ' })).toMatch(/^Text\. /);
    });

    it('promises no size for a drawing', () => {
        expect(overlayLabel(ink)).not.toContain('Alt');
        expect(overlayHelp(ink)).toBe('Arrow keys move it.');
        expect(overlayHelp(arrow)).toBe('Arrow keys move it, with Alt they move its end.');
    });
});

describe('sizes', () => {
    it('keeps the shape of a picture and the height of a rectangle', () => {
        expect(withWidth(picture, 240)).toEqual({ width: 240, height: 120 });
        expect(withWidth(rect, 240)).toEqual({ width: 240, height: 40 });
    });

    it('resizes one item with the keyboard, and an arrow at its end', () => {
        const state = { ...EMPTY_EDITOR, overlays: [rect, arrow] };
        expect(resize(state, 'rect', 10, -5).overlays).toEqual([{ ...rect, width: 110, height: 35 }, arrow]);
        expect(resize(state, 'arrow', 10, -5).overlays).toEqual([rect, { ...arrow, x2: 60, y2: 25 }]);
        expect(resize(state, 'rect', 10, 0).past).toHaveLength(1);
    });

    it('moves the end of an arrow that was taken hold of', () => {
        expect(resizeOverlay(arrow, 'nw', 5, 6)).toEqual({ ...arrow, x1: 15, y1: 16 });
        expect(resizeOverlay(arrow, 'se', 5, 6)).toEqual({ ...arrow, x2: 55, y2: 36 });
    });

    it('keeps the shape of a picture at a corner, but not at an edge', () => {
        expect(resizeOverlay(picture, 'se', 120, 60)).toEqual({ ...picture, width: 240, height: 120 });
        expect(resizeOverlay(picture, 'nw', 60, 30)).toEqual({ ...picture, x: 160, y: 130, width: 60, height: 30 });
        const wider = resizeOverlay(picture, 'ne', 60, 0) as ImageOverlay;
        expect(wider.width / wider.height).toBeCloseTo(2);
        expect(wider.y + wider.height).toBeCloseTo(160);
        expect(resizeOverlay(picture, 'e', 60, 0)).toEqual({ ...picture, width: 180 });
    });

    it('keeps the corner of a flat signature at the pointer', () => {
        const flat: ImageOverlay = { ...picture, width: 200, height: 6 };
        // Moving along the signature changes it by as much, and up or down hardly at all.
        expect((resizeOverlay(flat, 'se', 20, 0) as ImageOverlay).width).toBeCloseTo(220, 0);
        expect((resizeOverlay(flat, 'se', 0, 6) as ImageOverlay).width).toBeCloseTo(200, 0);
        const tiny = resizeOverlay(flat, 'nw', 900, 0) as ImageOverlay;
        expect(tiny.width).toBeCloseTo(8);
        expect(tiny.width / tiny.height).toBeCloseTo(200 / 6);
        expect([tiny.x + tiny.width, tiny.y + tiny.height]).toEqual([expect.closeTo(300), expect.closeTo(106)]);
    });

    it('changes a picture as a whole with the keyboard, by the same step both ways', () => {
        const state = { ...EMPTY_EDITOR, overlays: [picture] };
        expect(resize(state, 'picture', 12, 0).overlays).toEqual([{ ...picture, width: 132, height: 66 }]);
        expect(resize(state, 'picture', 0, 12).overlays).toEqual([{ ...picture, width: 132, height: 66 }]);
        expect((resize(state, 'picture', -500, 0).overlays![0] as ImageOverlay).width).toBe(8);
    });

    it('stops at the smallest size, with the other side in its place', () => {
        expect(resizeOverlay(rect, 'nw', 500, 500)).toEqual({ ...rect, x: 102, y: 52, width: 8, height: 8 });
        expect(resizeOverlay(rect, 'se', -500, -500)).toEqual({ ...rect, width: 8, height: 8 });
    });
});

describe('handleArea', () => {
    it('reaches the same way out and in on a large item', () => {
        expect(handleArea({ x: 100, y: 100, width: 200, height: 200 }, 'nw', 14)).toEqual({ x: 86, y: 86, width: 28, height: 28 });
        expect(handleArea({ x: 100, y: 100, width: 200, height: 200 }, 's', 14)).toEqual({ x: 186, y: 286, width: 28, height: 28 });
    });

    it('leaves the middle of a small item free', () => {
        const small = { x: 0, y: 0, width: 24, height: 16 };
        for (const handle of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const) {
            const area = handleArea(small, handle, 14);
            const covers = area.x < 12 && area.x + area.width > 12 && area.y < 8 && area.y + area.height > 8;
            expect(covers, handle).toBe(false);
        }
        expect(handleArea(small, 'se', 14)).toEqual({ x: 18, y: 12, width: 20, height: 18 });
    });
});

describe('placing without a drag', () => {
    const page = { width: 600, height: 800 };

    it('puts the item of a tool in the middle of the page', () => {
        expect(overlayInMiddle('rect', 2, page)).toMatchObject({ kind: 'rect', pageIndex: 2, x: 220, y: 350, width: 160, height: 100 });
        expect(overlayInMiddle('line', 0, page)).toMatchObject({ kind: 'line', x1: 220, x2: 380, y1: 400, y2: 400 });
        expect(overlayInMiddle('text', 0, page, 14)).toMatchObject({ kind: 'text', x: 234, y: 396 });
    });

    it('stays on a small page', () => {
        expect(overlayInMiddle('highlight', 0, { width: 100, height: 100 })).toMatchObject({ x: 10, width: 80 });
    });

    it('has nothing ready for tools that need a hand or a choice', () => {
        for (const tool of ['ink', 'select', 'image'] as const) expect(overlayInMiddle(tool, 0, page)).toBeNull();
    });

    it('selects the new signature and marks it', () => {
        const file = { mime: 'image/png' as const, bytes: new Uint8Array(), width: 400, height: 200, url: 'blob:x' };
        const state = { ...EMPTY_EDITOR, sizes: [page] };
        const signed = addPicture(state, file, { share: 0.32, signature: true });
        const [placed] = signed.overlays!;
        expect(placed).toMatchObject({ kind: 'image', signature: true, width: 192, height: 96 });
        expect(signed.selectedId).toBe(placed.id);
        expect(stagger({ ...state, ...signed })).toBe(14);
        expect((addPicture(state, file).overlays![0] as ImageOverlay).signature).toBeUndefined();
    });
});

describe('on every page', () => {
    const upright = { width: 600, height: 800 };
    const wide = { width: 800, height: 600 };
    const small = { width: 200, height: 300 };
    const boundsOf = (state: Partial<EditorState>, page: number) => getOverlayBounds(state.overlays!.find(({ pageIndex }) => pageIndex === page)!);

    it('stands in the same place on pages of the same size', () => {
        const state = { ...EMPTY_EDITOR, sizes: [upright, upright, upright], overlays: [{ ...picture, pageIndex: 1 }], selectedId: 'picture' };
        const next = onEveryPage(state, 'picture');
        expect(next.overlays!.map(({ pageIndex }) => pageIndex)).toEqual([1, 0, 2]);
        for (const overlay of next.overlays!) expect(overlay).toMatchObject({ x: 100, y: 100, width: 120, height: 60 });
        expect(new Set(next.overlays!.map(({ id }) => id)).size).toBe(3);
        expect(next.selectedId).toBe('picture');
    });

    it('stays in its corner on a page of another size, and never beside the page', () => {
        const corner = { ...picture, x: 480, y: 740 };
        const next = onEveryPage({ ...EMPTY_EDITOR, sizes: [upright, wide, small], overlays: [corner] }, 'picture');
        expect(boundsOf(next, 1)).toMatchObject({ x: 680, y: 540 });
        expect(boundsOf(next, 2)).toMatchObject({ x: 80, y: 240 });
        expect(onPageOf({ ...picture, x: 240, y: 370 }, upright, wide)).toMatchObject({ x: 340, y: 270 });
    });

    it('counts the room that a turned item takes', () => {
        const turned: ImageOverlay = { ...picture, x: -30, y: 30, rotation: 90 };
        // It covers 60 by 120 points, from the top left corner of the page on.
        const moved = onPageOf(turned, upright, small) as ImageOverlay;
        expect([moved.x, moved.y]).toEqual([expect.closeTo(-30), expect.closeTo(30)]);
    });

    it('leaves out pages that have it already', () => {
        const state = { ...EMPTY_EDITOR, sizes: [upright, wide, small], overlays: [picture] };
        const once = { ...state, ...onEveryPage(state, 'picture') };
        expect(once.overlays).toHaveLength(3);
        expect(onEveryPage(once, 'picture')).toEqual({});
        // The way back from a page of another size does not end in exactly the same place.
        expect(onEveryPage(once, once.overlays[1].id)).toEqual({});
        const changed = { ...once, overlays: once.overlays.map((overlay) => (overlay.pageIndex === 2 ? { ...overlay, opacity: 0.5 } : overlay)) };
        expect(onEveryPage(changed, 'picture').overlays!.map(({ pageIndex }) => pageIndex)).toEqual([0, 1, 2, 2]);
    });
});

describe('steps for Undo', () => {
    const page = { width: 600, height: 800 };
    const empty: EditorState = { ...EMPTY_EDITOR, sizes: [page] };
    const after = (state: EditorState, values: Partial<EditorState>): EditorState => ({ ...state, ...values });

    it('keeps an item that is moved right after it was placed', () => {
        const placed = after(empty, add(empty, [rect]));
        const moved = after(placed, nudge(placed, 'rect', 5, 0));
        expect(undo(moved).overlays).toEqual([rect]);
        const wider = after(placed, change(placed, 'rect', { strokeWidth: 9 }));
        expect(undo(wider).overlays).toEqual([rect]);
    });

    it('takes the typing back together with a text that was just placed', () => {
        const placed = after(empty, add(empty, [text]));
        const first = after(placed, write(placed, 'text', 'H', true));
        const second = after(first, write(first, 'text', 'Hi', false));
        expect(second.overlays).toEqual([{ ...text, content: 'Hi' }]);
        expect(second.past).toHaveLength(1);
        expect(undo(second).overlays).toEqual([]);
    });

    it('makes the typing in an older text one step', () => {
        const placed = after(empty, add(empty, [text]));
        const moved = after(placed, nudge(placed, 'text', 5, 0));
        const first = after(moved, write(moved, 'text', 'H', true));
        const second = after(first, write(first, 'text', 'Hi', false));
        const back = after(second, undo(second));
        expect(back.overlays).toEqual([{ ...text, x: 5 }]);
        // Nothing is typed, nothing is kept.
        expect(moved.past).toHaveLength(2);
        expect(second.past).toHaveLength(3);
    });

    it('drops what Redo knows as soon as someone types', () => {
        const placed = after(empty, add(empty, [text]));
        const moved = after(placed, nudge(placed, 'text', 5, 0));
        const back = after(moved, undo(moved));
        expect(back.future).toHaveLength(1);
        const typed = after(back, write(back, 'text', 'H', true));
        expect(typed.future).toEqual([]);
        expect(undo(typed).overlays).toEqual([text]);
    });

    it('puts all back when the browser breaks a drag off', () => {
        const placed = after(empty, add(empty, [rect]));
        const moved = after(placed, nudge(placed, 'rect', 5, 0));
        const before = after(moved, undo(moved));
        const kept = after(before, keep(before));
        const dragged = after(kept, { overlays: [{ ...rect, x: 300 }], selectedId: 'rect' });
        expect(takeBack(dragged, before)).toEqual({ overlays: [rect], past: before.past, future: before.future, keptAt: before.keptAt, selectedId: 'rect' });
        // An item that was drawn in this drag goes.
        const drawn = after(kept, { overlays: [rect, arrow], selectedId: 'arrow' });
        expect(takeBack(drawn, before)).toMatchObject({ overlays: [rect], selectedId: null });
    });
});
