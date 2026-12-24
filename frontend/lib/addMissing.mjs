/**
 * pdf.js calls two functions that came late: Safari 17.4 and 18, Firefox 121 and 126, Chrome 119 and 126. Without them no
 * PDF opens. scripts/vendor.mjs also writes this in front of the worker, so it cannot use anything from outside.
 */
export const addMissing = () => {
    Promise.withResolvers ??= () => {
        const all = {};
        all.promise = new Promise((resolve, reject) => Object.assign(all, { resolve, reject }));
        return all;
    };
    URL.parse ??= (url, base) => {
        try {
            return new URL(url, base);
        } catch {
            return null;
        }
    };
};
