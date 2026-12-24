/** Moves the focus when the change of this event is on the page, for example to a box that was just added. */
export const focusSoon = (selector: string): void => {
    requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());
};
