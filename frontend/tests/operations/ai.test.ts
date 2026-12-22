import { MockLanguageModelV4 } from 'ai/test';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as summarize } from '@/app/api/ai/summarize/route';
import { POST as translate } from '@/app/api/ai/translate/route';
import { guessLanguage } from '@/lib/guessLanguage';
import { batchesOf, summarizeOnDevice, translateOnDevice } from '@/service/aiService';
import * as documentText from '@/service/operations/document-text';
import * as writeTranslation from '@/service/operations/write-translation';
import type { DocumentText } from '@/types/ai';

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

    it('fills batches up to the size', () => {
        const segments = [5, 5, 5, 20].map((size, id) => ({ id, page: 0, text: 'x'.repeat(size) }));
        expect(batchesOf(segments, 10).map((batch) => batch.length)).toEqual([2, 1, 1]);
    });
});

describe('AI in the cloud', () => {
    const asked: string[] = [];
    let answer: unknown;
    const call = (path: string, body: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) => new Request(`http://localhost${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const model = new MockLanguageModelV4({
        doGenerate: async ({ prompt }) => {
            asked.push(JSON.stringify(prompt));
            return { content: [{ type: 'text', text: JSON.stringify(answer) }], finishReason: { unified: 'stop', raw: undefined }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } }, warnings: [] };
        },
    });
    beforeEach(() => {
        asked.length = 0;
        vi.stubEnv('AI_GATEWAY_API_KEY', 'test');
        vi.stubGlobal('AI_SDK_DEFAULT_PROVIDER', { languageModel: () => model });
    });
    afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

    it('returns translations only for the pieces that were asked for', async () => {
        answer = { segments: [{ id: 3, text: 'Hafen' }, { id: 9, text: 'extra' }] };
        const response = await translate(call('/api/ai/translate', { target: 'de', segments: [{ id: 3, text: 'Harbour' }] }));
        expect(await response.json()).toEqual({ segments: [{ id: 3, text: 'Hafen' }] });
        expect(asked[0]).toContain('German');
    });

    it('drops page numbers that the document does not have', async () => {
        answer = { overview: 'Rules.', points: [{ text: 'Opens at eight.', pages: [7, 2, 2] }] };
        const response = await summarize(call('/api/ai/summarize', { length: 'short', language: 'same', pages: [{ page: 2, text: 'The office opens at eight.' }] }));
        expect(await response.json()).toEqual({ overview: 'Rules.', points: [{ text: 'Opens at eight.', pages: [2] }] });
    });

    it('is closed to other sites, without a key and for wrong input', async () => {
        const body = { target: 'de', segments: [{ id: 0, text: 'Harbour' }] };
        expect((await translate(call('/api/ai/translate', body, { 'sec-fetch-site': 'cross-site' }))).status).toBe(403);
        expect((await translate(call('/api/ai/translate', { ...body, target: 'xx' }))).status).toBe(400);
        vi.stubEnv('AI_GATEWAY_API_KEY', '');
        vi.stubEnv('AI_CLOUD', '');
        expect((await translate(call('/api/ai/translate', body))).status).toBe(503);
        expect(asked).toHaveLength(0);
    });
});
