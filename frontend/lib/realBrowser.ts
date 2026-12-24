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

export const fetchAsPerson = async (path: string, settings: RequestInit, signal?: AbortSignal): Promise<Response> => {
    prepare();
    const stop = new AbortController();
    const cancel = () => stop.abort(signal?.reason);
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel);
    // BotID waits for its script without an end and without listening to the signal.
    const stopped = new Promise<never>((_, refuse) => {
        if (stop.signal.aborted) refuse(stop.signal.reason);
        stop.signal.addEventListener('abort', () => refuse(stop.signal.reason));
    });
    const patience = setTimeout(() => { if (!sent.has(stop.signal)) stop.abort(new Error(BLOCKED)); }, 20_000);
    try {
        return await Promise.race([stopped, fetch(path, { ...settings, signal: stop.signal })]);
    } catch (error) {
        if (!(error instanceof Event)) throw error;
        // The script did not load. BotID would take the one that is there for loaded.
        (error.target as Element).remove();
        throw new Error(BLOCKED);
    } finally {
        clearTimeout(patience);
    }
};
