/** Moves the focus only when the pressed button went away with its screen, never from something a person chose. */
export const focusWhenLost = (node: HTMLElement | null | undefined): void => {
    if (!document.activeElement || document.activeElement === document.body) node?.focus({ preventScroll: true });
};
