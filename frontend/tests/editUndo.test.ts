import { describe, expect, it } from 'vitest';

import { canRedo, canUndo, createUndoStack, pushUndo, redoOnce, undoOnce } from '@/lib/editUndo';

describe('editUndo', () => {
    it('undoes and redoes snapshots', () => {
        let current = [1];
        let stack = createUndoStack<number[]>();

        stack = pushUndo(stack, current);
        current = [1, 2];
        stack = pushUndo(stack, current);
        current = [1, 2, 3];

        expect(canUndo(stack)).toBe(true);
        const undone = undoOnce(stack, current);
        expect(undone).not.toBeNull();
        current = undone!.current;
        stack = undone!.stack;
        expect(current).toEqual([1, 2]);

        const redone = redoOnce(stack, current);
        expect(redone).not.toBeNull();
        expect(redone!.current).toEqual([1, 2, 3]);
        expect(canRedo(redone!.stack)).toBe(false);
    });

    it('caps history length', () => {
        let stack = createUndoStack<number>();
        for (let i = 0; i < 60; i++)
            stack = pushUndo(stack, i, 50);

        expect(stack.past).toHaveLength(50);
        expect(stack.past[0]).toBe(10);
        expect(stack.past[49]).toBe(59);
    });

    it('clears redo on a new push', () => {
        let stack = pushUndo(createUndoStack<string>(), 'a');
        const undone = undoOnce(stack, 'b');
        expect(undone).not.toBeNull();
        stack = pushUndo(undone!.stack, undone!.current);
        expect(canRedo(stack)).toBe(false);
        expect(canUndo(stack)).toBe(true);
    });
});
