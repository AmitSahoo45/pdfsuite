import { initBotId } from 'botid/client/core';

/**
 * Sends a request together with the proof that a person in a real browser made it. The server asks for it before it
 * spends money (`requirePerson`). The proof comes from Vercel's BotID: the first such request loads a small script from
 * this site, and no other request does.
 */

const BLOCKED = 'The check for robots did not load. Check your internet connection, turn off blockers for this page, and try again.';

/** Requests that have their proof and are on their way. */
const sent = new WeakSet<AbortSignal>();
let ready = false;

const prepare = () => {
    if (ready) return;
    ready = true;
    const send = window.fetch;
    // BotID puts its own function in front of this one, and calls it once it has the proof.
    window.fetch = (address, settings) => {
        if (settings?.signal) sent.add(settings.signal);
        return send(address, settings);
    };
    initBotId({ protect: [{ path: '/api/ai/*', method: 'POST', advancedOptions: { checkLevel: 'basic' } }] });
};

const AGAIN = new Error('The check for robots started over.');

/** One try: waits for the proof, then sends. Answers null when the check started over before the request left. */
const attempt = async (path: string, settings: RequestInit, signal?: AbortSignal): Promise<Response | null> => {
    const stop = new AbortController();
    const cancel = () => stop.abort(signal?.reason);
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel);
    // BotID waits for its script without an end and without listening to the signal.
    const stopped = new Promise<never>((_, refuse) => {
        if (stop.signal.aborted) refuse(stop.signal.reason);
        stop.signal.addEventListener('abort', () => refuse(stop.signal.reason));
    });
    // A request that has left costs money, so it is never sent again. In the background the check takes up to minutes,
    // and there is nobody to tell.
    const leave = (reason: Error) => { if (!sent.has(stop.signal) && !document.hidden) stop.abort(reason); };
    const patience = setTimeout(() => leave(new Error(BLOCKED)), 20_000);
    // At these moments BotID starts over and forgets who waits for a proof.
    const again = () => leave(AGAIN);
    window.addEventListener('visibilitychange', again);
    window.addEventListener('online', again);
    try {
        return await Promise.race([stopped, fetch(path, { ...settings, signal: stop.signal })]);
    } catch (error) {
        if (error === AGAIN) return null;
        // BotID keeps a script that did not load or broke later, and would then fail for ever. This event makes it start over.
        if (!sent.has(stop.signal)) window.dispatchEvent(new Event('online'));
        // Its script did not load.
        throw error instanceof Event ? new Error(BLOCKED) : error;
    } finally {
        clearTimeout(patience);
        window.removeEventListener('visibilitychange', again);
        window.removeEventListener('online', again);
    }
};

export const fetchAsPerson = async (path: string, settings: RequestInit, signal?: AbortSignal): Promise<Response> => {
    prepare();
    for (;;) {
        const answer = await attempt(path, settings, signal);
        if (answer) return answer;
    }
};
