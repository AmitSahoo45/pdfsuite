interface Frame {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** The middle of a page, or the first free place below it. All numbers are fractions of the page. */
export const middleSpot = (taken: Frame[], width: number, height: number): Frame => {
    const x = (1 - width) / 2;
    const middle = (1 - height) / 2;
    for (let y = middle; y + height <= 1; y += height + 0.01)
        if (!taken.some((box) => box.x < x + width && x < box.x + box.width && box.y < y + height && y < box.y + box.height)) return { x, y, width, height };
    return { x, y: middle, width, height };
};

/** Where to go when a box is taken out: to the next one, or to the one before when it was the last. */
export const boxAfter = (boxes: { id: string }[], id: string): string | undefined => {
    const at = boxes.findIndex((box) => box.id === id);
    return (boxes[at + 1] ?? boxes[at - 1])?.id;
};
