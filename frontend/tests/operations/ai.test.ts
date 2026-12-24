import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as summarize } from '@/app/api/ai/summarize/route';
import { POST as translate } from '@/app/api/ai/translate/route';
import { guessLanguage } from '@/lib/guessLanguage';
import { batchesOf, summarizeOnDevice, translateInCloud, translateOnDevice } from '@/service/aiService';
import * as documentText from '@/service/operations/document-text';
import * as writeTranslation from '@/service/operations/write-translation';
import { TRANSLATE_BATCH, type DocumentText } from '@/types/ai';

import { asFile, only, quiet, textOf } from './helpers';

const letter = async (): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    page.drawText('Harbour rules', { x: 60, y: 760, size: 24, font });
    page.drawText('The office opens at eight and closes', { x: 60, y: 700, size: 12, font });
    page.drawText('at six in the evening on all working days.', { x: 60, y: 685, size: 12, font });
    page.drawText('2026', { x: 60, y: 600, size: 12, font });
    return doc.save();
};
const read = async (bytes: Uint8Array) => (await documentText.run([asFile(bytes)], null, quiet)).details as DocumentText;

describe('reading for an AI', () => {
    it('gives every paragraph an id and a page and leaves numbers out', async () => {
        const text = await read(await letter());
        expect(text.segments).toEqual([
            { id: 0, page: 0, text: 'Harbour rules' },
            { id: 1, page: 0, text: 'The office opens at eight and closes at six in the evening on all working days.' },
        ]);
    });

    it('knows common languages', () => {
        expect(guessLanguage('The office opens at eight and closes at six in the evening on all working days.')).toBe('en');
        expect(guessLanguage('Das Büro ist an allen Werktagen von acht bis sechs geöffnet und die Gebühr wird nicht erstattet.')).toBe('de');
        expect(guessLanguage('La oficina abre a las ocho y cierra a las seis de la tarde en los días laborables.')).toBe('es');
        expect(guessLanguage('कार्यालय सभी कार्य दिवसों में आठ बजे खुलता है')).toBe('hi');
        expect(guessLanguage('कार्यालय आठ वाजता उघडते आणि सहा वाजता बंद होते आहे')).toBe('mr');
        expect(guessLanguage('事務所は八時に開きます。')).toBe('ja');
        expect(guessLanguage('Контора відчиняється о восьмій і зачиняється о шостій')).toBe('uk');
        expect(guessLanguage('12 34')).toBeNull();
    });
});

describe('writing a translation', () => {
    const texts = { 0: 'Hafenordnung', 1: 'Das Büro öffnet um acht Uhr und schließt an allen Werktagen um sechs Uhr abends, außer an Feiertagen.' };

    it('replaces the text and keeps the rest', async () => {
        const bytes = only((await writeTranslation.run([asFile(await letter())], { texts, target: 'de', output: 'pdf' }, quiet)).outputs);
        const text = (await textOf(bytes)).join(' ').replace(/\s+/g, ' ');
        expect(text).toContain('Hafenordnung');
        expect(text).toContain('außer an Feiertagen.');
        expect(text).toContain('2026');
        expect(text).not.toContain('Harbour');
        expect(text).not.toContain('evening');
    });

    it('keeps numbers that were written in one go with the words', async () => {
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const page = doc.addPage([595, 842]);
        page.node.setFontDictionary(PDFName.of('F1'), font.ref);
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream('BT /F1 12 Tf 60 700 Td [(Subtotal)-18000(1234.50)] TJ 0 -40 Td [(          Remaining money)] TJ ET')));
        const bytes = await doc.save();
        const { segments } = await read(bytes);
        const [result] = (await writeTranslation.run([asFile(bytes)], { texts: Object.fromEntries(segments.map(({ id, text }) => [id, text.replace(/\p{L}+/gu, 'Neu')])), target: 'de', output: 'pdf' }, quiet)).outputs;
        const text = (await textOf(result.bytes)).join(' ');
        expect(segments.length).toBeGreaterThan(0);
        expect(text).toContain('1234.50');
        expect(text).not.toMatch(/Subtotal|Remaining/);
    });

    it('puts each page before its translation', async () => {
        const [result] = (await writeTranslation.run([asFile(await letter())], { texts, target: 'hi', output: 'both' }, quiet)).outputs;
        expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(2);
        expect(result.filename).toMatch(/original-and-hindi\.pdf$/);
    });

    it('writes a Word file', async () => {
        const [result] = (await writeTranslation.run([asFile(await letter())], { texts, target: 'de', output: 'word' }, quiet)).outputs;
        expect(result.filename).toMatch(/german\.docx$/);
    });
});

describe('AI on the device', () => {
    it('translates a repeated text once and counts failures', async () => {
        const translator = { translate: vi.fn(async (text: string) => { if (text === 'bad') throw new Error('no'); return text.toUpperCase(); }) };
        const segments = ['a', 'a', 'bad'].map((text, id) => ({ id, page: 0, text }));
        const done = await translateOnDevice(translator, { segments, pageCount: 1, characters: 5 }, quiet);
        expect(done).toEqual({ texts: { 0: 'A', 1: 'A' }, missing: 1, cutAt: null });
        expect(translator.translate).toHaveBeenCalledTimes(2);
    });

    it('ties the points of a long document to their pages', async () => {
        const segments = [0, 1, 2].map((page) => ({ id: page, page, text: 'x'.repeat(6000) }));
        const points = { summarize: vi.fn(async () => '* First **point**\n* Second point') };
        const overview = { summarize: vi.fn(async () => 'All of it.') };
        const { summary } = await summarizeOnDevice({ points, overview }, { segments, pageCount: 3, characters: 18_000 }, quiet);
        expect(points.summarize).toHaveBeenCalledTimes(3);
        expect(summary.overview).toBe('All of it.');
        expect(summary.points[2]).toEqual({ text: 'First point', pages: [2] });
    });

    it('stops paying after a part that fails, and keeps the finished ones', async () => {
        const segments = Array.from({ length: 12 }, (_, id) => ({ id, page: 0, text: 'x'.repeat(TRANSLATE_BATCH) }));
        const text = { segments, pageCount: 1, characters: 12 * TRANSLATE_BATCH };
        let calls = 0;
        vi.stubGlobal('fetch', async (_path: string, { body }: { body: string }) => {
            calls += 1;
            if (calls === 3) return Response.json({ error: 'At its limit.' }, { status: 503 });
            return Response.json({ segments: (JSON.parse(body) as { segments: { id: number }[] }).segments.map(({ id }) => ({ id, text: 'fertig' })) });
        });
        try {
            const done = await translateInCloud('de', text, quiet);
            // Four run side by side, so a few were on their way already.
            expect(calls).toBeLessThan(12);
            expect(done.stopped).toBe('At its limit.');
            expect(Object.keys(done.texts)).toHaveLength(calls - 1);
            expect(done.missing).toBe(12 - (calls - 1));
            vi.stubGlobal('fetch', async () => Response.json({ error: 'At its limit.' }, { status: 503 }));
            await expect(translateInCloud('de', text, quiet)).rejects.toThrow('At its limit.');
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('fills batches up to the size', () => {
        const segments = [5, 5, 5, 20].map((size, id) => ({ id, page: 0, text: 'x'.repeat(size) }));
        expect(batchesOf(segments, 10).map((batch) => batch.length)).toEqual([2, 1, 1]);
    });
});

describe('AI in the cloud', () => {
    interface Asked { url: string; key: string | null; body: { model: string; system: string; fallbacks?: string; output_config: { effort: string; format: { type: string } } } }
    const asked: Asked[] = [];
    /** What Claude answers, one entry per request: an answer, a reason to stop without one, or an error status. */
    let answers: (object | string | number)[];
    const events = (answer: object | string): string => {
        const list = [
            { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: 'claude', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
            { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
            { type: 'content_block_stop', index: 0 },
            { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
            { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: typeof answer === 'string' ? '{"segments": [' : JSON.stringify(answer) } },
            { type: 'content_block_stop', index: 1 },
            { type: 'message_delta', delta: { stop_reason: typeof answer === 'string' ? answer : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
            { type: 'message_stop' },
        ];
        return list.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
    };
    const call = (path: string, body: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) => new Request(`http://localhost${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const one = { target: 'de', segments: [{ id: 3, text: 'Harbour' }] };
    const ask = async (body: unknown = one) => { const response = await translate(call('/api/ai/translate', body)); return { status: response.status, body: await response.json() }; };

    beforeEach(() => {
        asked.length = 0;
        answers = [{ segments: [{ id: 3, text: 'Hafen' }] }];
        for (const name of ['AI_MODEL', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN']) vi.stubEnv(name, '');
        vi.stubEnv('ANTHROPIC_API_KEY', 'console-key');
        vi.stubGlobal('fetch', async (url: string | URL, init: RequestInit) => {
            const headers = new Headers(init.headers);
            asked.push({ url: String(url), key: headers.get('authorization') ?? headers.get('x-api-key'), body: JSON.parse(String(init.body)) });
            const answer = answers[Math.min(asked.length, answers.length) - 1];
            if (typeof answer === 'number') return Response.json({ type: 'error', error: { type: 'some_error', message: 'no' } }, { status: answer, headers: { 'retry-after-ms': '1' } });
            return new Response(events(answer), { headers: { 'Content-Type': 'text/event-stream' } });
        });
    });
    afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

    it('returns translations only for the pieces that were asked for', async () => {
        answers = [{ segments: [{ id: 3, text: 'Hafen' }, { id: 9, text: 'extra' }] }];
        expect(await ask()).toEqual({ status: 200, body: { segments: [{ id: 3, text: 'Hafen' }] } });
        expect(asked).toHaveLength(1);
        expect(asked[0].url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
        expect(asked[0].key).toContain('console-key');
        expect(asked[0].body).toMatchObject({ model: 'claude-opus-5-6', fallbacks: 'default', output_config: { effort: 'low', format: { type: 'json_schema' } } });
        expect(asked[0].body.system).toContain('German');
    });

    it('drops page numbers that the document does not have', async () => {
        answers = [{ overview: 'Rules.', points: [{ text: 'Opens at eight.', pages: [7, 2, 2] }] }];
        const response = await summarize(call('/api/ai/summarize', { length: 'short', language: 'same', pages: [{ page: 2, text: 'The office opens at eight.' }] }));
        expect(await response.json()).toEqual({ overview: 'Rules.', points: [{ text: 'Opens at eight.', pages: [2] }] });
    });

    it('uses the model that the owner chose', async () => {
        vi.stubEnv('AI_MODEL', 'claude-haiku-5-5');
        await ask();
        expect(asked[0].body.model).toBe('claude-haiku-5-5');
    });

    it('asks once more when the answer did not fit', async () => {
        answers = ['schema_enforcement_failed', { segments: [{ id: 3, text: 'Hafen' }] }];
        expect((await ask()).status).toBe(200);
        answers = ['schema_enforcement_failed'];
        expect((await ask()).status).toBe(502);
        expect(asked).toHaveLength(4);
    });

    it('says why there is no answer', async () => {
        answers = ['refusal'];
        expect(await ask()).toEqual({ status: 422, body: { error: expect.stringContaining('declined') } });
        answers = ['max_tokens'];
        expect((await ask()).status).toBe(502);
    });

    it('tells the owner in the log when the account is the problem, and the visitor only that it does not work', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => { });
        for (const status of [401, 402, 429, 529]) {
            asked.length = 0;
            answers = [status];
            const { status: answered, body } = await ask();
            expect(answered).toBe(503);
            expect(JSON.stringify(body)).not.toMatch(/key|billing|some_error/);
        }
        expect(log).toHaveBeenCalledTimes(4);
        expect(JSON.stringify(log.mock.calls.map(([error]) => String(error)))).not.toContain('console-key');
    });

    it('is closed to other sites, without a key and for wrong input', async () => {
        expect((await translate(call('/api/ai/translate', one, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
        expect((await ask({ ...one, target: 'xx' })).status).toBe(400);
        vi.stubEnv('ANTHROPIC_API_KEY', '');
        expect((await ask()).status).toBe(503);
        expect(asked).toHaveLength(0);
    });
});
