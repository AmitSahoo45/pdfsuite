import { EDIT_UNDO_CAP } from '@/types/editOverlay';

export interface UndoStack<T> {
    past: T[];
    future: T[];
}

export const createUndoStack = <T>(): UndoStack<T> => ({
    past: [],
    future: [],
});

export const pushUndo = <T>(stack: UndoStack<T>, snapshot: T, cap = EDIT_UNDO_CAP): UndoStack<T> => {
    const past = [...stack.past, snapshot];
    if (past.length > cap)
        past.splice(0, past.length - cap);

    return {
        past,
        future: [],
    };
};

export const undoOnce = <T>(
    stack: UndoStack<T>,
    current: T
): { stack: UndoStack<T>; current: T } | null => {
    if (stack.past.length === 0)
        return null;

    const past = stack.past.slice(0, -1);
    const previous = stack.past[stack.past.length - 1];
    return {
        current: previous,
        stack: {
            past,
            future: [current, ...stack.future],
        },
    };
};

export const redoOnce = <T>(
    stack: UndoStack<T>,
    current: T
): { stack: UndoStack<T>; current: T } | null => {
    if (stack.future.length === 0)
        return null;

    const [next, ...future] = stack.future;
    return {
        current: next,
        stack: {
            past: [...stack.past, current],
            future,
        },
    };
};

export const canUndo = <T>(stack: UndoStack<T>): boolean => stack.past.length > 0;
export const canRedo = <T>(stack: UndoStack<T>): boolean => stack.future.length > 0;
