/** Carries files from one tool to the next without a trip through the disk. Lives as long as the page does. */
let waiting: File[] = [];

export const setHandoff = (files: File[]): void => { waiting = files; };

export const takeHandoff = (): File[] => {
    const files = waiting;
    waiting = [];
    return files;
};

export const hasHandoff = (): boolean => waiting.length > 0;
