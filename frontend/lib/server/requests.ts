import { checkBotId } from 'botid/server';

/** Checks that every endpoint of this app makes before it does any work. */

export class PublicError extends Error {
    constructor(message: string, readonly status = 400) {
        super(message);
        this.name = 'PublicError';
    }
}

/** Only our own pages may call the API. Browsers set this header and scripts cannot change it. */
export const requireSameOrigin = (request: Request): void => {
    const site = request.headers.get('sec-fetch-site');
    const origin = request.headers.get('origin');
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
    let same = site === 'same-origin';
    if (!site && origin) try { same = new URL(origin).host === host; } catch { same = false; }
    if (!same) throw new PublicError('This address only works from the PDFSuite pages.', 403);
};

/**
 * Only people in a real browser may use what costs money. Vercel reads the proof that the page adds to its requests
 * (`lib/realBrowser.ts`). Without a clear answer nobody gets through.
 */
export const requirePerson = async (): Promise<void> => {
    const { isBot } = await checkBotId({ advancedOptions: { checkLevel: 'basic' } });
    if (isBot === false) return;
    if (isBot) throw new PublicError('This browser did not pass the check for robots. Turn off blockers for this page and load it again, or use a browser with its own AI.', 403);
    throw new Error('The check for robots gave no answer.');
};

/** Reads JSON without trusting the announced length. */
export const readJson = async (request: Request, maxBytes: number): Promise<unknown> => {
    if (!request.headers.get('content-type')?.startsWith('application/json')) throw new PublicError('Send JSON.', 415);
    if (Number(request.headers.get('content-length') ?? 0) > maxBytes) throw new PublicError('This is too long.', 413);
    const reader = request.body?.getReader();
    if (!reader) throw new PublicError('Send JSON.');
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) { await reader.cancel(); throw new PublicError('This is too long.', 413); }
        chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new PublicError('This is not valid JSON.'); }
};

/** Vercel writes this header itself, so a visitor cannot choose another address. */
export const addressOf = (request: Request): string => request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local';

const windows = new Map<string, { start: number; used: number }>();

/** Counts per visitor inside one server instance. It stops a loop in one browser; the hard limit is the rule of the Vercel Firewall. */
export const limitRate = (request: Request, name: string, allowed: number, cost = 1, seconds = 60): void => {
    const now = Date.now();
    if (windows.size > 5000) for (const [key, { start }] of windows) if (now - start > 3_600_000) windows.delete(key);
    const key = `${name}:${addressOf(request)}`;
    const window = windows.get(key);
    if (!window || now - window.start > seconds * 1000) { windows.set(key, { start: now, used: cost }); return; }
    if (window.used + cost > allowed) throw new PublicError('That was a lot in a short time. Wait a little and try again.', 429);
    window.used += cost;
};

export const answerError = (error: unknown, fallback: string): Response => {
    if (error instanceof PublicError) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: fallback }, { status: 500 });
};
