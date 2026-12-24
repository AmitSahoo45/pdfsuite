import type { Announcements, ScreenReaderInstructions } from '@dnd-kit/core';

import { count } from './format';

export interface Moving {
    /** How a sentence starts: "report.pdf", "Page 2" or "3 pages". */
    name: string;
    place: number;
    total: number;
}

/** "Page 3" for one page, "4 pages" for more. */
export const nameOfPages = (pages: { id: string }[], which: Set<string>): string => {
    const places = pages.flatMap(({ id }, index) => (which.has(id) ? [index + 1] : []));
    return places.length === 1 ? `Page ${places[0]}` : count(places.length, 'page');
};

export const movedTo = ({ name, place, total }: Moving): string => `${name} moved to position ${place} of ${total}.`;

/** What a screen reader says while something is dragged. `describe` names the item and tells its place when it is let go over another one, or over itself. */
export const dragMessages = (describe: (id: string, over: string) => Moving): { announcements: Announcements; screenReaderInstructions: ScreenReaderInstructions } => {
    let moved = false;
    const back = (id: string) => {
        const { name, place, total } = describe(id, id);
        return `${name} put back at position ${place} of ${total}.`;
    };
    return {
        screenReaderInstructions: { draggable: 'Press Space to pick it up, the arrow keys to move it, Space to drop it and Escape to put it back.' },
        announcements: {
            onDragStart: ({ active }) => {
                moved = false;
                const { name, place, total } = describe(String(active.id), String(active.id));
                return `${name} picked up, position ${place} of ${total}.`;
            },
            onDragOver: ({ active, over }) => {
                // The pick-up itself counts as a move over its own place, and would cut off what was just said.
                if (!over || (over.id === active.id && !moved)) return undefined;
                moved = true;
                return movedTo(describe(String(active.id), String(over.id)));
            },
            onDragEnd: ({ active, over }) => {
                if (!over) return back(String(active.id));
                const { name, place, total } = describe(String(active.id), String(over.id));
                return `${name} dropped at position ${place} of ${total}.`;
            },
            onDragCancel: ({ active }) => back(String(active.id)),
        },
    };
};
