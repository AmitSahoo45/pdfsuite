import type { Active, Over } from '@dnd-kit/core';
import { describe, expect, it } from 'vitest';

import { dragMessages, nameOfPages } from '@/lib/dragMessages';
import { moveTogether } from '@/lib/moveTogether';

const files = ['a', 'b', 'c'];
const { announcements } = dragMessages((id, over) => ({ name: `${id}.pdf`, place: files.indexOf(over) + 1, total: files.length }));
const at = (active: string, over: string | null = null) => ({ active: { id: active } as Active, over: over === null ? null : { id: over } as Over });

describe('dragMessages', () => {
    it('names the file and its place from the pick-up to the drop', () => {
        expect(announcements.onDragStart(at('a'))).toBe('a.pdf picked up, position 1 of 3.');
        expect(announcements.onDragOver(at('a', 'b'))).toBe('a.pdf moved to position 2 of 3.');
        expect(announcements.onDragEnd(at('a', 'b'))).toBe('a.pdf dropped at position 2 of 3.');
    });

    it('is silent over its own place until it moved', () => {
        announcements.onDragStart(at('b'));
        expect(announcements.onDragOver(at('b', 'b'))).toBeUndefined();
        announcements.onDragOver(at('b', 'c'));
        expect(announcements.onDragOver(at('b', 'b'))).toBe('b.pdf moved to position 2 of 3.');
        announcements.onDragStart(at('b'));
        expect(announcements.onDragOver(at('b', 'b'))).toBeUndefined();
    });

    it('says where it is after Escape or a drop beside the list', () => {
        announcements.onDragStart(at('c'));
        announcements.onDragOver(at('c', 'a'));
        expect(announcements.onDragCancel(at('c', 'a'))).toBe('c.pdf put back at position 3 of 3.');
        expect(announcements.onDragEnd(at('c'))).toBe('c.pdf put back at position 3 of 3.');
    });

    it('says how many chosen pages move and where the first one lands', () => {
        const pages = ['1', '2', '3', '4', '5'].map((id) => ({ id }));
        const group = new Set(['1', '4', 'deleted']);
        const messages = dragMessages((id, over) => ({ name: nameOfPages(pages, group), place: moveTogether(pages, group, id, over).findIndex((page) => group.has(page.id)) + 1, total: pages.length })).announcements;
        expect(messages.onDragStart(at('1'))).toBe('2 pages picked up, position 1 of 5.');
        expect(messages.onDragOver(at('1', '3'))).toBe('2 pages moved to position 3 of 5.');
        expect(messages.onDragEnd(at('1', '3'))).toBe('2 pages dropped at position 3 of 5.');
        expect(nameOfPages(pages, new Set(['4']))).toBe('Page 4');
    });
});

describe('moveTogether', () => {
    const items = ['1', '2', '3', '4', '5'].map((id) => ({ id }));
    const move = (group: string[], id: string, over: string) => moveTogether(items, new Set(group), id, over).map((item) => item.id).join('');

    it('puts one item in the place of the other', () => {
        expect(move(['2'], '2', '4')).toBe('13425');
        expect(move(['4'], '4', '2')).toBe('14235');
    });

    it('takes the group along in its order', () => {
        expect(move(['1', '4'], '1', '3')).toBe('23145');
        expect(move(['2', '5'], '5', '1')).toBe('25134');
    });

    it('changes nothing over one of the group', () => {
        expect(moveTogether(items, new Set(['1', '3']), '1', '3')).toBe(items);
    });
});
