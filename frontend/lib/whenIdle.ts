/** Runs something once the page has loaded and rests, so it never competes with what someone waits for. Returns a function that calls it off. */
export const whenIdle = (task: () => void): (() => void) => {
    let callOff = () => window.removeEventListener('load', plan);
    const plan = () => {
        // Safari has no requestIdleCallback.
        if (typeof window.requestIdleCallback === 'function') {
            const id = window.requestIdleCallback(task, { timeout: 5000 });
            callOff = () => window.cancelIdleCallback(id);
        } else {
            const id = setTimeout(task, 1000);
            callOff = () => clearTimeout(id);
        }
    };
    if (document.readyState === 'complete') plan();
    else window.addEventListener('load', plan, { once: true });
    return () => callOff();
};
