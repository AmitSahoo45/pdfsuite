import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';

import { guessLanguage } from '@/lib/guessLanguage';
import { batchesOf, summarizeInCloud, summarizeOnDevice, translateInCloud, translateOnDevice } from '@/service/aiService';
import * as documentText from '@/service/operations/document-text';
import * as writeTranslation from '@/service/operations/write-translation';
import { CLOUD_LIMIT, TRANSLATE_BATCH, type DocumentText } from '@/types/ai';

import { asFile, only, quiet, textOf } from './helpers';

vi.mock('@/lib/realBrowser', () => ({ fetchAsPerson: (path: string, settings: RequestInit) => fetch(path, { ...settings, headers: { ...settings.headers, 'x-is-human': 'proof' } }) }));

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

    it('fills batches up to the size, which counts bytes', () => {
        const segments = [5, 5, 5, 20].map((size, id) => ({ id, page: 0, text: 'x'.repeat(size) }));
        expect(batchesOf(segments, 10).map((batch) => batch.length)).toEqual([2, 1, 1]);
        const hindi = [2, 2, 2].map((size, id) => ({ id, page: 0, text: 'क'.repeat(size) }));
        expect(batchesOf(hindi, 12).map((batch) => batch.length)).toEqual([2, 1]);
    });

    it('sends no more bytes than the server takes, and says where it stopped', async () => {
        const sent: string[] = [];
        vi.stubGlobal('fetch', async (path: string, { body, headers }: { body: string; headers: Record<string, string> }) => {
            // The server answers nobody else.
            expect(headers['x-is-human']).toBe('proof');
            sent.push(body);
            return Response.json(path.endsWith('summarize') ? { overview: '', points: [] } : { segments: (JSON.parse(body) as { segments: { id: number }[] }).segments.map(({ id }) => ({ id, text: 'fertig' })) });
        });
        try {
            // Every page has 3000 letters and 9000 bytes.
            const segments = Array.from({ length: 30 }, (_, page) => ({ id: page, page, text: 'क'.repeat(3000) }));
            const text = { segments, pageCount: 30, characters: 90_000 };
            const { cutAt } = await translateInCloud('de', text, quiet);
            const translated = (cutAt ?? 31) - 1;
            expect(translated * 9000).toBeLessThanOrEqual(CLOUD_LIMIT.translate);
            expect((translated + 1) * 9000).toBeGreaterThan(CLOUD_LIMIT.translate);
            expect(sent).toHaveLength(translated);
            const summary = await summarizeInCloud('short', 'same', text, quiet);
            expect(((summary.cutAt ?? 31) - 1) * 9000).toBeLessThanOrEqual(CLOUD_LIMIT.summarize);
            expect((summary.cutAt ?? 31) * 9000).toBeGreaterThan(CLOUD_LIMIT.summarize);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
