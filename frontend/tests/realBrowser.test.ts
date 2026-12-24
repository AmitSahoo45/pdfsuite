import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** As much of a page as Vercel's own check needs. The check itself is the real one. */
interface Script { src: string; onload: () => void; onerror: (event: Event) => void; remove: () => void }
let scripts: Script[];
/** What becomes of the script of the check: it answers, it is blocked, or it loads and never says anything. */
let script: 'answers' | 'blocked' | 'silent';
const answer = () => { (globalThis as unknown as { V_C: { push: (proof: object) => void } }).V_C.push({ b: 0, v: '1', e: 'proof', d: 0 }); };
/** Requests that left the page. */
const left: { path: string; proof: string | null; body: unknown }[] = [];
let fetchAsPerson: typeof import('@/lib/realBrowser').fetchAsPerson;

beforeEach(async () => {
    scripts = [];
    script = 'answers';
    left.length = 0;
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('location', new URL('https://pdfsuite.test/translate-pdf'));
    vi.stubGlobal('addEventListener', () => { });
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
                    if (script === 'blocked') { const event = new Event('error'); Object.defineProperty(event, 'target', { value: node }); node.onerror(event); return; }
                    if (script === 'answers') answer();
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
