import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LuaFactory } from 'wasmoon';
import { z } from 'zod';

import { POST as summarize } from '@/app/api/ai/summarize/route';
import { POST as translate } from '@/app/api/ai/translate/route';
import { askClaude, explainCloud } from '@/lib/server/ai';

/** What Vercel says about the sender. An answer without `isBot` is an error of the check. */
const person = vi.hoisted(() => ({ check: async (): Promise<{ isBot?: boolean }> => ({ isBot: false }) }));
vi.mock('botid/server', () => ({ checkBotId: () => person.check() }));
/** Work that Vercel finishes even when the visitor has left. */
const kept = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock('next/server', () => ({ after: (work: Promise<unknown>) => { kept.push(work); } }));

const DOLLAR = 1_000_000_000;
const DAY = 86_400;

/** The counters of the store, in billionths of a dollar. */
const counters = new Map<string, { amount: number; seconds: number }>();
/** What the store bills: every command, and every one that a script runs. */
const commands: (string | number)[][] = [];
const runCommand = (name: string, key: string, value: number): number => {
    commands.push([name, key, value]);
    const counter = counters.get(key) ?? { amount: 0, seconds: Infinity };
    if (name === 'INCRBY' && Number.isSafeInteger(value)) { counters.set(key, { ...counter, amount: counter.amount + value }); return counter.amount + value; }
    if (name === 'EXPIRE' && counters.has(key)) { counters.set(key, { ...counter, seconds: value }); return 1; }
    throw new Error(`ERR ${name}`);
};
/** Scripts run in a real interpreter, as they do in the store. */
const lua = await new LuaFactory().createEngine();
lua.global.set('read', (key: string) => counters.has(key) && String(counters.get(key)!.amount));
lua.global.set('run', (name: string, key: string, value: string) => runCommand(name, key, Number(value)));
lua.global.set('bill', (name: string) => { commands.push([name]); });
lua.doStringSync(`redis = { call = function(name, ...)
    if name ~= 'MGET' then return run(name, ...) end
    bill(name)
    local found = {}
    for i, key in ipairs({...}) do found[i] = read(key) end
    return found
end }`);
const runScript = ([script, count, ...values]: (string | number)[]): number => {
    commands.push(['EVAL', script, count, ...values]);
    const list = (items: (string | number)[]) => `{${items.map((item) => JSON.stringify(String(item))).join()}}`;
    return lua.doStringSync(`KEYS = ${list(values.slice(0, Number(count)))} ARGV = ${list(values.slice(Number(count)))} ${script}`) as number;
};
let store: 'up' | 'refuses' | 'fails' | 'empty' | 'unreachable' | 'silent';
const runStore = async ({ body, headers, signal }: RequestInit): Promise<Response> => {
    if (store === 'unreachable') throw new TypeError('fetch failed');
    if (store === 'silent') return new Promise((_, stop) => signal?.addEventListener('abort', () => stop(signal.reason)));
    if (store === 'empty') return Response.json([]);
    if (store === 'fails') return Response.json([{ error: 'ERR max requests limit exceeded' }]);
    if (store === 'refuses' || new Headers(headers).get('authorization') !== `Bearer ${process.env.KV_REST_API_TOKEN}`) return Response.json({ error: 'WRONGPASS invalid or missing auth token' }, { status: 401 });
    const list = JSON.parse(String(body)) as (string | number)[][];
    return Response.json(list.map(([name, ...values]) => {
        try {
            return { result: name === 'EVAL' ? runScript(values) : runCommand(String(name), String(values[0]), Number(values[1])) };
        } catch (error) {
            return { error: (error as Error).message };
        }
    }));
};
const amounts = () => Object.fromEntries([...counters].map(([key, { amount }]) => [key.split(':').length === 3 ? 'visitor' : key.split('-').length === 3 ? 'day' : 'month', amount]));

interface Asked { url: string; key: string | null; signal: AbortSignal; body: { model: string; max_tokens: number; system: string; metadata: { user_id: string }; output_config: { effort: string; format: { type: string } } } }
const asked: Asked[] = [];
/** An answer, a reason to stop without one, an error status, a line that breaks, or silence. */
type Answer = object | 'refusal' | 'max_tokens' | 'breaks' | 'silence' | number;
let answers: Answer[];
let counted: number;
let used: { input_tokens: number; output_tokens: number } | 'all of it';
/** Claude writes its answer when this is over. */
let pause: Promise<void>;
/** Lets Claude wait until the function that comes back is called. */
const holdClaude = () => { const { promise, resolve } = Promise.withResolvers<void>(); pause = promise; return resolve; };
/** The highest price of a request, as the site has to count it. */
const highestOf = ({ max_tokens }: Asked['body']) => (Math.ceil(counted * 1.05) + 1000) * 100 + max_tokens * 500;
const runClaude = async (url: string, init: RequestInit): Promise<Response> => {
    if (url.includes('/count_tokens')) return Response.json({ input_tokens: counted });
    const body = JSON.parse(String(init.body)) as Asked['body'];
    const headers = new Headers(init.headers);
    asked.push({ url, key: headers.get('authorization') ?? headers.get('x-api-key'), signal: init.signal!, body });
    const answer = answers[Math.min(asked.length, answers.length) - 1];
    if (typeof answer === 'number') return Response.json({ type: 'error', error: { type: 'some_error', message: 'no' } }, { status: answer, headers: { 'retry-after-ms': '1' } });
    const { input_tokens, output_tokens } = used === 'all of it' ? { input_tokens: counted, output_tokens: body.max_tokens } : used;
    const start = [{ type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }];
    const words = typeof answer === 'string' ? '{"segments": [' : JSON.stringify(answer);
    const rest = [
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: words } },
        { type: 'content_block_stop', index: 1 },
        { type: 'message_delta', delta: { stop_reason: typeof answer === 'string' ? answer : 'end_turn', stop_sequence: null }, usage: { output_tokens } },
        { type: 'message_stop' },
    ];
    return new Response(new ReadableStream({
        start: (stream) => {
            const send = (events: object[]) => { for (const event of events) stream.enqueue(new TextEncoder().encode(`event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`)); };
            send(start);
            if (answer === 'breaks') { setTimeout(() => stream.error(new TypeError('terminated')), 5); return; }
            if (answer === 'silence') { init.signal?.addEventListener('abort', () => stream.error(init.signal?.reason)); return; }
            init.signal?.addEventListener('abort', () => stream.error(init.signal?.reason));
            void pause.then(() => { send(rest); stream.close(); });
        },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
};

const german = { target: 'de', segments: [{ id: 3, text: 'Harbour' }] };
const short = { length: 'short', language: 'same', pages: [{ page: 2, text: 'The office opens at eight.' }] };
const send = async (route: typeof translate, body: unknown, { headers = {}, signal }: { headers?: Record<string, string>; signal?: AbortSignal } = {}) => {
    const response = await route(new Request('https://pdfsuite.test/api', {
        method: 'POST', body: JSON.stringify(body), signal, headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', 'x-real-ip': '203.0.113.7', ...headers },
    }));
    return { status: response.status, body: await response.json() as { error: string } };
};
const from = (address: string) => ({ headers: { 'x-real-ip': address } });
/** Asks until this visitor gets no more, and returns the refusal. */
const useUp = async () => {
    for (let times = 0; times < 50; times += 1) { const answer = await send(summarize, short); if (answer.status !== 200) return answer; }
    throw new Error('Nothing ran out.');
};

let months = 0;
beforeEach(() => {
    // Every test has a month of its own, so that no counter and no memory of one reaches the next.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, months += 1, 10, 12) });
    counters.clear();
    for (const list of [commands, asked, kept]) list.length = 0;
    person.check = async () => ({ isBot: false });
    store = 'up';
    counted = 1000;
    pause = Promise.resolve();
    used = { input_tokens: 1200, output_tokens: 300 };
    answers = [{ overview: '', points: [], segments: [{ id: 3, text: 'Hafen' }] }];
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']) vi.stubEnv(name, '');
    vi.stubEnv('CLAUDE_API_KEY', 'console-key');
    vi.stubEnv('KV_REST_API_URL', 'https://store.test');
    vi.stubEnv('KV_REST_API_TOKEN', 'store-key');
    vi.stubGlobal('fetch', async (address: string | URL, init: RequestInit) => {
        const url = String(address);
        if (url === 'https://store.test/pipeline') return runStore(init);
        if (url.startsWith('https://api.anthropic.com/v1/messages')) return runClaude(url, init);
        throw new Error(`Nobody should call ${url}`);
    });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Claude in the cloud', () => {
    it('returns translations only for the pieces that were asked for', async () => {
        answers = [{ segments: [{ id: 3, text: 'Hafen' }, { id: 9, text: 'extra' }] }];
        expect(await send(translate, german)).toEqual({ status: 200, body: { segments: [{ id: 3, text: 'Hafen' }] } });
        expect(asked).toHaveLength(1);
        expect(asked[0].key).toContain('console-key');
        // The prices in lib/server/ai.ts are those of this model.
        expect(asked[0].body).toMatchObject({ model: 'claude-haiku-5-5', output_config: { effort: 'low', format: { type: 'json_schema' } } });
        expect(asked[0].body.system).toContain('German');
    });

    it('drops page numbers that the document does not have', async () => {
        answers = [{ overview: 'Rules.', points: [{ text: 'Opens at eight.', pages: [7, 2, 2] }] }];
        expect((await send(summarize, short)).body).toEqual({ overview: 'Rules.', points: [{ text: 'Opens at eight.', pages: [2] }] });
    });

    it('says why there is no answer', async () => {
        answers = ['refusal'];
        expect(await send(translate, german)).toEqual({ status: 422, body: { error: expect.stringContaining('declined') } });
        answers = ['max_tokens'];
        expect((await send(translate, german)).status).toBe(502);
    });

    it('tells the owner in the log when the account is the problem, and the visitor only that it does not work', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => { });
        for (const status of [400, 401, 402, 429, 529]) {
            asked.length = 0;
            answers = [status];
            const { status: answered, body } = await send(translate, german);
            expect(answered).toBe(503);
            expect(body.error).not.toMatch(/key|billing|some_error/);
        }
        expect(log).toHaveBeenCalledTimes(5);
        expect(log.mock.calls.map(([error]) => String(error)).join()).not.toContain('console-key');
    });

    it('refuses text that is too long, empty or for no known language before anything is paid', async () => {
        // Three bytes a letter: what a text costs follows its bytes, not its letters.
        const hindi = Array.from({ length: 4 }, (_, id) => ({ id, text: 'क'.repeat(2300) }));
        expect((await send(translate, { target: 'de', segments: hindi })).status).toBe(413);
        expect((await send(summarize, { ...short, pages: [{ page: 1, text: 'क'.repeat(70_000) }] })).status).toBe(413);
        expect((await send(translate, { target: 'de', segments: [{ id: 1, text: '' }] })).status).toBe(400);
        expect((await send(translate, { ...german, target: 'xx' })).status).toBe(400);
        expect((await send(summarize, { ...short, pages: [{ page: 1, text: '' }] })).status).toBe(400);
        expect(asked).toHaveLength(0);
        expect(counters.size).toBe(0);
    });
});

describe('how long it may take', () => {
    it('limits what Claude writes', async () => {
        await send(translate, { target: 'ta', segments: [{ id: 1, text: 'x'.repeat(20_000) }] });
        await send(summarize, { ...short, length: 'long' });
        expect(asked).toHaveLength(2);
        for (const { body } of asked) expect(body.max_tokens).toBeLessThanOrEqual(32_000);
    });

    it('gives up in time, and counts the longest answer', async () => {
        answers = ['silence'];
        const request = new Request('https://pdfsuite.test/api', { headers: { 'x-real-ip': '203.0.113.7' } });
        const failure = await askClaude({ request, instructions: '', prompt: 'x', answer: z.object({}), maxTokens: 1000, seconds: 0.2 }).catch(explainCloud);
        expect(failure).toMatchObject({ status: 504, message: expect.stringContaining('too long') });
        expect(asked[0].signal.aborted).toBe(true);
        expect(amounts().day).toBe(highestOf(asked[0].body));
    });
});

describe('who may ask', () => {
    const nothingHappened = () => { expect(asked).toHaveLength(0); expect(commands).toHaveLength(0); };

    it('refuses other sites', async () => {
        for (const [route, body] of [[translate, german], [summarize, short]] as const) expect((await send(route, body, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
        nothingHappened();
    });

    it('refuses robots', async () => {
        person.check = async () => ({ isBot: true });
        for (const [route, body] of [[translate, german], [summarize, short]] as const) expect(await send(route, body)).toEqual({ status: 403, body: { error: expect.stringContaining('robots') } });
        nothingHappened();
    });

    it('refuses visitors from places where Anthropic does not allow the use of Claude', async () => {
        const at = (country: string, region: string) => ({ headers: { 'x-vercel-ip-country': country, 'x-vercel-ip-country-region': region } });
        // Crimea is one of the parts of Ukraine that are closed.
        for (const place of [at('RU', 'MOW'), at('CN', 'BJ'), at('UA', '43')]) for (const [route, body] of [[translate, german], [summarize, short]] as const) expect(await send(route, body, place)).toEqual({ status: 451, body: { error: expect.stringContaining('country') } });
        nothingHappened();
        for (const place of [at('IN', 'KA'), at('UA', '30')]) expect((await send(translate, german, place)).status).toBe(200);
    });

    it('refuses everybody while the check for robots does not work', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => { });
        person.check = async () => ({});
        expect((await send(translate, german)).status).toBe(500);
        person.check = async () => { throw new Error('no token'); };
        expect((await send(translate, german)).status).toBe(500);
        nothingHappened();
    });

    it('is closed until the key and the store are both set up', async () => {
        for (const name of ['CLAUDE_API_KEY', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']) {
            vi.stubEnv(name, '');
            expect((await send(translate, german)).status, name).toBe(503);
            vi.stubEnv(name, name === 'KV_REST_API_URL' ? 'https://store.test' : 'something');
        }
        vi.stubEnv('CLAUDE_API_KEY', '');
        // Older versions of this app have none of these limits, and they start when they find a key under this name.
        vi.stubEnv('ANTHROPIC_API_KEY', 'console-key');
        expect((await send(summarize, short)).status).toBe(503);
        nothingHappened();
    });
});

describe('what the cloud may cost', () => {
    it('counts what Claude really used', async () => {
        await send(translate, german);
        // 1200 tokens in at 0.10 dollars a million, 300 out at 0.50 dollars.
        expect(amounts()).toEqual({ month: 270_000, day: 270_000, visitor: 270_000 });
        used = { input_tokens: 2000, output_tokens: 1000 };
        await send(summarize, short, from('203.0.113.8'));
        expect(amounts()).toMatchObject({ month: 970_000, day: 970_000, visitor: 700_000 });
    });

    it('counts five times as much for more than 100,000 tokens', async () => {
        used = { input_tokens: 100_000, output_tokens: 1000 };
        await send(summarize, short);
        expect(amounts().day).toBe(10_500_000);
        used = { input_tokens: 100_001, output_tokens: 1000 };
        await send(summarize, short);
        expect(amounts().day).toBe(10_500_000 + 52_500_500);
    });

    it('holds back the highest price until Claude is done', async () => {
        const goOn = holdClaude();
        const waiting = send(translate, german);
        await vi.waitFor(() => expect(asked).toHaveLength(1));
        const highest = highestOf(asked[0].body);
        expect(amounts()).toEqual({ month: highest, day: highest, visitor: highest });
        goOn();
        await waiting;
        expect(amounts().day).toBe(270_000);
    });

    it('never spends more than the share of a day, even with 50 visitors at once who use all they can', async () => {
        counted = 90_000;
        used = 'all of it';
        const all = await Promise.all(Array.from({ length: 50 }, (_, index) => send(summarize, short, from(`203.0.113.${index}`))));
        const answered = all.filter(({ status }) => status === 200).length;
        expect(all.filter(({ status }) => status === 429)).toHaveLength(50 - answered);
        expect(asked).toHaveLength(answered);
        // Each costs 0.014 dollars, so about 35 fit into half a dollar.
        expect(answered).toBeGreaterThan(25);
        expect(amounts().day).toBeLessThanOrEqual(0.5 * DOLLAR);
        expect(all.find(({ status }) => status === 429)?.body.error).toContain('today');
    });

    it('gives one visitor only a part of the day', async () => {
        counted = 90_000;
        used = 'all of it';
        expect(await useUp()).toEqual({ status: 429, body: { error: expect.stringContaining('Your internet connection') } });
        expect(amounts().visitor).toBeLessThanOrEqual(0.2 * DOLLAR);
        expect((await send(summarize, short, from('198.51.100.9'))).status).toBe(200);
    });

    it('does not let one visitor close the cloud for the others', async () => {
        counted = 90_000;
        used = 'all of it';
        // Together they would cost more than the whole day.
        const greedy = (await Promise.all(Array.from({ length: 40 }, () => send(summarize, short)))).filter(({ status }) => status === 429);
        expect(greedy.length).toBeGreaterThan(20);
        for (const { body } of greedy) expect(body.error).toContain('Your internet connection');
        expect((await send(summarize, short, from('198.51.100.9'))).status).toBe(200);
    });

    it('lets others in as soon as there is room again', async () => {
        counted = 90_000;
        const goOn = holdClaude();
        let refused = 0;
        const all = Array.from({ length: 40 }, async (_, index) => { if ((await send(summarize, short, from(`203.0.113.${index}`))).status === 429) refused += 1; });
        // Only those that do not fit are refused.
        await vi.waitFor(() => expect(asked.length + refused).toBe(40));
        expect(asked).toHaveLength(34);
        goOn();
        await Promise.all(all);
        expect((await send(summarize, short, from('198.51.100.9'))).status).toBe(200);
    });

    it('stops when the share of the month is used up', async () => {
        const month = new Date().toISOString().slice(0, 7);
        await send(translate, german);
        const name = [...counters.keys()].find((key) => key.endsWith(month))!;
        counters.set(name, { amount: 5 * DOLLAR - 1000, seconds: 40 * DAY });
        asked.length = 0;
        const before = JSON.stringify(amounts());
        expect(await send(translate, german, from('198.51.100.9'))).toEqual({ status: 429, body: { error: expect.stringContaining('month') } });
        expect(asked).toHaveLength(0);
        expect(JSON.stringify(amounts())).toBe(before);
    });

    it('starts again with a new day', async () => {
        counted = 90_000;
        used = 'all of it';
        await useUp();
        vi.setSystemTime(Date.now() + DAY * 1000);
        expect((await send(summarize, short)).status).toBe(200);
    });

    it('refuses a text that costs more than one visitor may spend', async () => {
        counted = 400_000;
        expect(await send(summarize, short)).toEqual({ status: 413, body: { error: expect.stringContaining('Split') } });
        expect(asked).toHaveLength(0);
        expect(counters.size).toBe(0);
    });

    it('asks nothing while the store gives no answer', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => { });
        const { timeout } = AbortSignal;
        vi.spyOn(AbortSignal, 'timeout').mockImplementation((time) => timeout.call(AbortSignal, time / 100));
        for (const state of ['refuses', 'fails', 'empty', 'unreachable', 'silent'] as const) {
            store = state;
            expect((await send(translate, german)).status, state).toBe(503);
        }
        expect(asked).toHaveLength(0);
        expect(log).toHaveBeenCalledTimes(5);
        expect(log.mock.calls.join()).not.toContain('store-key');
    });

    it('counts nothing for a request that Claude turned away', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => { });
        answers = [529];
        expect((await send(translate, german)).status).toBe(503);
        // Once more, and not a third time.
        expect(asked).toHaveLength(2);
        expect(amounts()).toEqual({ month: 0, day: 0, visitor: 0 });
    });

    it('counts only the answer when Claude was busy at first', async () => {
        answers = [529, { segments: [{ id: 3, text: 'Hafen' }] }];
        expect((await send(translate, german)).status).toBe(200);
        expect(amounts().day).toBe(270_000);
    });

    it('counts the longest answer when the line broke, because nobody says what it cost', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => { });
        answers = ['breaks'];
        expect((await send(translate, german)).status).toBe(503);
        expect(amounts().day).toBe(highestOf(asked[0].body));
    });

    it('counts both requests when the first one got lost on its way', async () => {
        const outside = fetch;
        let lost = 0;
        vi.stubGlobal('fetch', async (address: string | URL, init: RequestInit) => {
            if (String(address).includes('/v1/messages') && !String(address).includes('count_tokens') && lost === 0) { lost += 1; throw new TypeError('fetch failed', { cause: new Error('other side closed') }); }
            return outside(address, init);
        });
        expect((await send(translate, german)).status).toBe(200);
        expect(amounts().day).toBe(2 * 270_000);
    });

    it('lets Claude finish when the visitor leaves, because only then its cost is known', async () => {
        const goOn = holdClaude();
        const visitor = new AbortController();
        const waiting = send(translate, german, { signal: visitor.signal });
        await vi.waitFor(() => expect(asked).toHaveLength(1));
        visitor.abort();
        await new Promise((done) => setTimeout(done, 20));
        expect(asked[0].signal.aborted).toBe(false);
        goOn();
        await waiting;
        expect(amounts()).toEqual({ month: 270_000, day: 270_000, visitor: 270_000 });
        // Vercel keeps the function alive until that is written down.
        expect(kept).toHaveLength(1);
        await kept[0];
    });

    it('keeps the highest price when the real one cannot be written down', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => { });
        const outside = fetch;
        vi.stubGlobal('fetch', async (address: string | URL, init: RequestInit) => {
            const answer = await outside(address, init);
            if (String(address).endsWith('/v1/messages')) store = 'unreachable';
            return answer;
        });
        expect((await send(translate, german)).status).toBe(200);
        expect(amounts().day).toBeGreaterThan(270_000);
        expect(log).toHaveBeenCalledTimes(1);
    });

    it('takes a whole block of IPv6 addresses for one visitor', async () => {
        const visitors = () => [...counters.keys()].filter((key) => key.split(':').length === 3).length;
        for (const address of ['2001:db8:1:2::5', '2001:0DB8:1:2:aaaa:bbbb:cccc:dddd', '2001:db8:1:2:0:0:0:1']) await send(translate, german, from(address));
        expect(visitors()).toBe(1);
        await send(translate, german, from('2001:db8:1:3::5'));
        expect(visitors()).toBe(2);
        await send(translate, german, from('::ffff:203.0.113.7'));
        await send(translate, german, from('203.0.113.7'));
        expect(visitors()).toBe(3);
    });

    it('tells the store neither the address, nor the text, nor the key', async () => {
        await send(translate, german);
        const first = [...counters.keys()].find((key) => key.split(':').length === 3)!;
        expect(JSON.stringify(commands)).not.toMatch(/203\.0\.113|Harbour|console-key/);
        vi.setSystemTime(Date.now() + DAY * 1000);
        await send(translate, german);
        // The next day the same visitor has another name.
        expect([...counters.keys()].filter((key) => key.endsWith(first.split(':')[2]))).toHaveLength(1);
        expect([...counters.keys()].filter((key) => key.split(':').length === 3)).toHaveLength(2);
    });

    it('gives Anthropic a name for each visitor, and nobody else can find out who it is', async () => {
        const nameFor = async (address: string) => { await send(translate, german, from(address)); return asked.at(-1)!.body.metadata.user_id; };
        const name = await nameFor('203.0.113.7');
        expect(name).toMatch(/^[0-9a-f]{32}$/);
        expect(await nameFor('203.0.113.7')).toBe(name);
        expect(await nameFor('203.0.113.8')).not.toBe(name);
        // Anthropic knows the first key and Upstash the second. Either alone could try all addresses.
        vi.stubEnv('KV_REST_API_TOKEN', 'other-store-key');
        expect(await nameFor('203.0.113.7')).not.toBe(name);
        vi.stubEnv('KV_REST_API_TOKEN', 'store-key');
        vi.stubEnv('CLAUDE_API_KEY', 'other-console-key');
        expect(await nameFor('203.0.113.7')).not.toBe(name);
        vi.stubEnv('CLAUDE_API_KEY', 'console-key');
        vi.setSystemTime(Date.now() + DAY * 1000);
        expect(await nameFor('203.0.113.7')).not.toBe(name);
    });

    it('lets every counter end by itself, those of visitors within two days', async () => {
        await send(translate, german);
        expect(counters.size).toBe(3);
        for (const [key, { seconds }] of counters) expect(seconds, key).toBeLessThanOrEqual(key.split('-').length === 3 ? DAY : 40 * DAY);
        // A counter that ends early would allow more than its share.
        for (const [key, { seconds }] of counters) expect(seconds, key).toBeGreaterThanOrEqual(key.split('-').length === 3 ? DAY : 31 * DAY);
    });

    it('remembers a refusal for a minute, because every question to the store counts too', async () => {
        counted = 90_000;
        used = 'all of it';
        await useUp();
        const before = commands.length;
        for (let tries = 0; tries < 20; tries += 1) expect((await send(summarize, short)).status).toBe(429);
        expect(commands).toHaveLength(before);
        vi.setSystemTime(Date.now() + 61_000);
        expect((await send(summarize, short)).status).toBe(429);
        // The free store takes half a million commands a month.
        expect(commands).toHaveLength(before + 2);
    });
});
