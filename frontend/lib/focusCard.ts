/** After a card was removed: the focus goes to the same button of the card that took its place, or of the last one. `other` is for an empty list. */
export const focusCard = (list: HTMLElement | null, at: number, other?: HTMLElement | null): void => {
    // The card is still there until the list is drawn again.
    requestAnimationFrame(() => {
        const buttons = [...(list?.querySelectorAll<HTMLElement>('[data-remove]') ?? [])];
        (buttons[Math.min(at, buttons.length - 1)] ?? other)?.focus();
    });
};
