/** What the page and the server agree on for saving a web page. */
export interface WebPageOptions {
    pageSize: 'a4' | 'letter' | 'a3' | 'long';
    landscape: boolean;
    margin: 'none' | 'small' | 'normal';
    screen: 'desktop' | 'tablet' | 'phone';
    /** The look on screen, or the version that the site made for printing. */
    look: 'screen' | 'print';
    hidePopups: boolean;
}

export const DEFAULT_WEB_PAGE_OPTIONS: WebPageOptions = { pageSize: 'a4', landscape: false, margin: 'small', screen: 'desktop', look: 'screen', hidePopups: true };
