import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TRANSLATE_BATCH } from '@/types/ai';

const askClaude = vi.hoisted(() => vi.fn(async (question: { maxTokens: number; seconds: number }) => {
    void question;
    return { overview: '', points: [], segments: [] };
}));
vi.mock('@/lib/server/ai', () => ({ askClaude, explainCloud: (error: unknown) => error, requireCloud: () => { } }));

const { POST: translate } = await import('@/app/api/ai/translate/route');
const { POST: summarize } = await import('@/app/api/ai/summarize/route');

let visitor = 0;
const send = (route: typeof translate, body: unknown, headers: Record<string, string> = {}) => route(new Request('https://pdfsuite.test/api', {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', 'x-real-ip': `visitor ${visitor}`, ...headers },
}));

/** How many requests in a row a visitor gets an answer for. */
const answered = async (request: () => Promise<Response>): Promise<number> => {
    for (let count = 0; count < 2000; count += 1) if ((await request()).status === 429) return count;
    return Infinity;
};

beforeEach(() => { visitor += 1; });
afterEach(() => { askClaude.mockClear(); });

describe('AI endpoints', () => {
    it('take the pieces that a page sends, and nothing from another site', async () => {
        const body = { target: 'de', segments: [{ id: 1, text: 'Hello' }] };
        expect((await send(translate, body)).status).toBe(200);
        expect((await send(translate, body, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
        expect(askClaude).toHaveBeenCalledTimes(1);
    });

    it('count small requests as well, because their instructions are paid too', async () => {
        expect(await answered(() => send(translate, { target: 'de', segments: [{ id: 1, text: 'a' }] }))).toBeLessThan(200);
        expect(await answered(() => send(summarize, { length: 'short', language: 'same', pages: [{ page: 1, text: 'a' }] }))).toBeLessThan(200);
    });

    it('count the ids and marks around many tiny pieces', async () => {
        const segments = Array.from({ length: 400 }, (_, id) => ({ id: 9_000_000 + id, text: 'a' }));
        const tiny = await answered(() => send(translate, { target: 'de', segments }));
        const plain = await answered(() => send(translate, { target: 'de', segments: [{ id: 1, text: 'a' }] }, { 'x-real-ip': 'someone else' }));
        expect(tiny).toBeLessThan(plain);
    });

    it('refuse text that is too long or empty before anything is paid', async () => {
        const long = Array.from({ length: 3 }, (_, id) => ({ id, text: 'x'.repeat(TRANSLATE_BATCH) }));
        expect((await send(translate, { target: 'de', segments: long })).status).toBe(413);
        expect((await send(translate, { target: 'de', segments: [{ id: 1, text: '' }] })).status).toBe(400);
        expect((await send(summarize, { length: 'short', language: 'same', pages: [{ page: 1, text: '' }] })).status).toBe(400);
        expect(askClaude).not.toHaveBeenCalled();
    });

    it('limit how much is written and how long it takes', async () => {
        await send(translate, { target: 'de', segments: [{ id: 1, text: 'x'.repeat(TRANSLATE_BATCH) }] });
        await send(summarize, { length: 'long', language: 'de', pages: [{ page: 1, text: 'Hello' }] });
        expect(askClaude).toHaveBeenCalledTimes(2);
        for (const [{ maxTokens, seconds }] of askClaude.mock.calls) {
            expect(maxTokens).toBeLessThanOrEqual(32_000);
            expect(seconds).toBeLessThan(180);
        }
    });
});
