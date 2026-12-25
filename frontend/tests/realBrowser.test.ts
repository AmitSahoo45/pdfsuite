import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** As much of a page as Vercel's own check needs. The check itself is the real one. */
interface Script { src: string; onload: () => void; onerror: (event: Event) => void; remove: () => void }
let scripts: Script[];
/** What becomes of the script of the check: it answers, it is blocked, it loads and never says anything, or it answers once and breaks when it renews itself. */
let script: 'answers' | 'blocked' | 'silent' | 'breaks';
const push = (proof: unknown) => { (globalThis as unknown as { V_C: { push: (proof: unknown) => void } }).V_C.push(proof); };
const PROOF = { b: 0, v: '1', e: 'proof', d: 0 };
const answer = () => { push(PROOF); };
const failureOf = (target: unknown) => Object.defineProperty(new Event('error'), 'target', { value: target });
/** The visitor goes to another tab, or comes back. */
let page: EventTarget;
const turn = (hidden: boolean) => { Object.assign(document, { hidden }); page.dispatchEvent(new Event('visibilitychange')); };
/** Requests that left the page. */
const left: { path: string; proof: string | null; body: unknown }[] = [];
let fetchAsPerson: typeof import('@/lib/realBrowser').fetchAsPerson;

beforeEach(async () => {
    scripts = [];
    script = 'answers';
    left.length = 0;
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('location', new URL('https://pdfsuite.test/translate-pdf'));
    page = new EventTarget();
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
    vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
    vi.stubGlobal('dispatchEvent', page.dispatchEvent.bind(page));
    vi.stubGlobal('V_C', undefined);
    vi.stubGlobal('XMLHttpRequest', class { open() { } send() { } setRequestHeader() { } });
    vi.stubGlobal('document', {
        hidden: false,
        querySelector: (selector: string) => scripts.find(({ src }) => selector.includes(src)) ?? null,
        createElement: () => { const node: Partial<Script> = { remove: () => { scripts = scripts.filter((other) => other !== node); } }; return node; },
        head: {
            appendChild: (node: Script) => {
                scripts.push(node);
                setTimeout(() => {
                    if (script === 'blocked') { node.onerror(failureOf(node)); return; }
                    if (script === 'answers') answer();
                    if (script === 'breaks') { let uses = 0; push(() => { uses += 1; return uses === 1 ? PROOF : Promise.reject(failureOf(node)); }); }
                    node.onload();
                }, 1);
            },
        },
    });
    vi.stubGlobal('fetch', async (path: string, { headers, body, signal }: RequestInit = {}) => {
        if (signal?.aborted) throw signal.reason;
        left.push({ path, proof: new Headers(headers).get('x-is-human'), body });
        return Response.json({ fine: true });
    });
    vi.resetModules();
    ({ fetchAsPerson } = await import('@/lib/realBrowser'));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ask = (signal?: AbortSignal) => fetchAsPerson('/api/ai/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, signal);

describe('proof of a real browser', () => {
    it('goes along with every request for the cloud, and with no other', async () => {
        const answers = await Promise.all([ask(), ask(), ask()]);
        expect(await answers[0].json()).toEqual({ fine: true });
        await fetch('/api/html-to-pdf', { method: 'POST' });
        expect(left).toHaveLength(4);
        for (const { path, proof, body } of left.slice(0, 3)) {
            expect(path).toBe('/api/ai/translate');
            expect(proof).toContain('proof');
            expect(body).toBe('{}');
        }
        expect(left[3].proof).toBeNull();
        expect(scripts).toHaveLength(1);
    });

    it('is not asked for before the first request', () => {
        expect(scripts).toHaveLength(0);
    });

    it('says what to do when the check is blocked, and tries again the next time', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => { });
        script = 'blocked';
        await expect(ask()).rejects.toThrow('blockers');
        expect(left).toHaveLength(0);
        script = 'answers';
        expect((await ask()).ok).toBe(true);
    });

    it('tells everyone who waits at once that the check is blocked', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'error').mockImplementation(() => { });
        script = 'blocked';
        const failures: string[] = [];
        for (let part = 0; part < 4; part += 1) void ask().catch(({ message }: Error) => { failures.push(message); });
        await vi.advanceTimersByTimeAsync(1000);
        expect(failures).toHaveLength(4);
        for (const failure of failures) expect(failure).toContain('blockers');
    });

    it('starts over the next time when the check broke later', async () => {
        script = 'breaks';
        expect((await ask()).ok).toBe(true);
        await expect(ask()).rejects.toThrow('blockers');
        script = 'answers';
        expect((await ask()).ok).toBe(true);
        expect(left).toHaveLength(2);
    });

    it.each([['the visitor cancelled', 5000], ['the time was up', 25_000]])('loads the check again when nothing came of it before %s', async (_, wait) => {
        vi.useFakeTimers();
        script = 'silent';
        const visitor = new AbortController();
        ask(visitor.signal).catch(() => { });
        await vi.advanceTimersByTimeAsync(wait);
        visitor.abort();
        await vi.advanceTimersByTimeAsync(100);
        script = 'answers';
        let answered = false;
        void ask().then(({ ok }) => { answered = ok; });
        await vi.advanceTimersByTimeAsync(1000);
        expect(answered).toBe(true);
        expect(left).toHaveLength(1);
    });

    it('gives up when the check never ends, and then sends nothing, not even later', async () => {
        vi.useFakeTimers();
        script = 'silent';
        const asking = expect(ask()).rejects.toThrow('blockers');
        await vi.advanceTimersByTimeAsync(30_000);
        await asking;
        answer();
        await vi.advanceTimersByTimeAsync(1000);
        expect(left).toHaveLength(0);
    });

    it('waits in the background as long as the check needs there', async () => {
        vi.useFakeTimers();
        script = 'silent';
        turn(true);
        const asking = ask();
        asking.catch(() => { });
        await vi.advanceTimersByTimeAsync(90_000);
        answer();
        await vi.advanceTimersByTimeAsync(1000);
        expect(left).toHaveLength(1);
        expect(left[0].proof).toContain('proof');
        expect((await asking).ok).toBe(true);
    });

    it.each([
        ['the visitor comes back', () => { turn(true); turn(false); }],
        ['the connection comes back', () => { page.dispatchEvent(new Event('online')); }],
    ])('starts over when %s, and still sends only once', async (_, happens) => {
        vi.useFakeTimers();
        script = 'silent';
        const asking = Promise.all([ask(), ask()]);
        await vi.advanceTimersByTimeAsync(5000);
        // The check has its own ears for this. It forgets who is waiting.
        script = 'answers';
        happens();
        await vi.advanceTimersByTimeAsync(1000);
        expect(left).toHaveLength(2);
        expect((await asking).map(({ ok }) => ok)).toEqual([true, true]);
        answer();
        await vi.advanceTimersByTimeAsync(1000);
        expect(left).toHaveLength(2);
    });

    it('gives up a while after the visitor came back, when the check still never ends', async () => {
        vi.useFakeTimers();
        script = 'silent';
        turn(true);
        let failure = '';
        void ask().catch(({ message }: Error) => { failure = message; });
        await vi.advanceTimersByTimeAsync(300_000);
        expect(failure).toBe('');
        turn(false);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(failure).toContain('blockers');
        expect(left).toHaveLength(0);
    });

    it('does not send a second time when the visitor comes back while Claude works', async () => {
        vi.useFakeTimers();
        const outside = fetch;
        vi.stubGlobal('fetch', async (path: string, settings: RequestInit) => {
            const answered = await outside(path, settings);
            await new Promise((done) => setTimeout(done, 60_000));
            return answered;
        });
        const asking = ask();
        await vi.advanceTimersByTimeAsync(10_000);
        turn(true);
        turn(false);
        page.dispatchEvent(new Event('online'));
        await vi.advanceTimersByTimeAsync(100_000);
        expect((await asking).ok).toBe(true);
        expect(left).toHaveLength(1);
    });

    it('lets Claude work for minutes once the request has left', async () => {
        vi.useFakeTimers();
        const outside = fetch;
        vi.stubGlobal('fetch', (path: string, settings: RequestInit) => new Promise((done) => setTimeout(() => done(outside(path, settings)), 150_000)));
        const asking = ask();
        await vi.advanceTimersByTimeAsync(200_000);
        expect((await asking).ok).toBe(true);
    });

    it('stops at once when the visitor cancels during the check, and then sends nothing', async () => {
        script = 'silent';
        const visitor = new AbortController();
        const asking = ask(visitor.signal);
        setTimeout(() => visitor.abort(), 20);
        await expect(asking).rejects.toThrow('abort');
        answer();
        await new Promise((done) => setTimeout(done, 20));
        expect(left).toHaveLength(0);
        await expect(ask(visitor.signal)).rejects.toThrow('abort');
        expect(left).toHaveLength(0);
    });
});
