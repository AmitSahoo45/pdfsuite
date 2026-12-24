/** Id of the one status region, which the layout keeps on every page. A region that appears together with its text is often not read out. */
export const ANNOUNCER_ID = 'announcer';

let clear: ReturnType<typeof setTimeout> | undefined;

/** Tells people who use a screen reader what just happened, without moving their focus. */
export const announce = (message: string): void => {
    const region = document.getElementById(ANNOUNCER_ID);
    if (!region) return;
    // The same words twice would be no change, so nothing would be read out.
    region.textContent = region.textContent === message ? `${message}\u00a0` : message;
    clearTimeout(clear);
    // Old news should not stand in the page for someone who reads it from top to bottom.
    clear = setTimeout(() => { region.textContent = ''; }, 8000);
};
