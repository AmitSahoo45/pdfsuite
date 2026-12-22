/** Lets any button open the tool finder without threading props through the page. */
const OPEN_EVENT = 'pdfsuite:open-finder';

export const openToolFinder = (): void => {
    window.dispatchEvent(new CustomEvent(OPEN_EVENT));
};

export const onOpenToolFinder = (listener: () => void): (() => void) => {
    window.addEventListener(OPEN_EVENT, listener);
    return () => window.removeEventListener(OPEN_EVENT, listener);
};
