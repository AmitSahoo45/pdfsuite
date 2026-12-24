import { flushSync } from 'react-dom';

import { isSmallScreen } from '@/lib/smallScreen';

/** Id of the area with the page, which the options next to it need as well. */
export const PAGE_AREA = 'edited-page';

const area = () => document.getElementById(PAGE_AREA);
const itemOf = (id: string) => area()?.querySelector<SVGGElement>(`[data-overlay="${id}"]`);

/**
 * For an item that is in view already. Without one, the page gets the focus. A press with the pointer needs no ring:
 * coming from a text box, browsers would draw one around the whole page.
 */
export const focusItem = (id: string | null, ring = false) => (id ? itemOf(id) : area())?.focus({ preventScroll: true, focusVisible: ring } as FocusOptions);

/** Makes a change that places something, and moves the focus to it, so the arrow keys move it at once. */
export const placeItem = (id: string | null | undefined, change: () => void) => {
    flushSync(change);
    const box = area()?.querySelector('textarea');
    if (box) box.focus();
    else if (id) itemOf(id)?.focus();
    if (!isSmallScreen()) return;
    // The pressed button can stand far below the page, and a line of text can lie outside the part of the page in view.
    if (box) box.scrollIntoView({ block: 'center', inline: 'start' });
    else area()?.scrollIntoView({ block: 'center' });
};

/** Makes a change that lets go of the selected item. When the focus goes with it, the page gets it. */
export const letGo = (change: () => void) => {
    const before = document.activeElement;
    flushSync(change);
    if (before && (!before.isConnected || before.matches('[data-overlay]'))) area()?.focus({ preventScroll: !isSmallScreen() });
};

/** Moves to the first of the options, which on a small screen stand below the page. */
export const showPanel = (change?: () => void) => {
    if (change) flushSync(change);
    const small = isSmallScreen();
    const panel = document.getElementById('tool-panel');
    (panel?.querySelector<HTMLElement>('input:not([type="radio"]), input:checked, button') ?? panel)?.focus({ preventScroll: small });
    if (small) panel?.scrollIntoView();
};
