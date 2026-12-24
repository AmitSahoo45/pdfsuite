import { SUMMARY_LANGUAGES, startModel, summarizerApi, translatorApi, type DeviceSummarizer, type DeviceTranslator, type SummarizerSettings } from '@/lib/deviceAi';
import { fetchAsPerson } from '@/lib/realBrowser';
import { throwIfAborted } from '@/service/processing';
import { CLOUD_LIMIT, TRANSLATE_BATCH, bytesOf, type DocumentText, type Summary, type SummaryLength, type SummaryPoint, type TextSegment } from '@/types/ai';
import type { OperationContext } from '@/types/operation';

const post = async <Answer>(path: string, body: unknown, signal?: AbortSignal): Promise<Answer> => {
    let answer: Response;
    try {
        answer = await fetchAsPerson(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, signal);
    } catch (error) {
        if (signal?.aborted || !(error instanceof TypeError)) throw error;
        throw new Error('The server could not be reached. The cloud needs an internet connection.');
    }
    const data = await answer.json().catch(() => null) as (Answer & { error?: string }) | null;
    if (!answer.ok || !data) throw new Error(data?.error ?? 'The cloud did not answer. Try again.');
    return data;
};

/** The first time, a browser needs up to a minute before it says how far its download is. */
const starting = ({ onProgress }: OperationContext) => {
    onProgress({ label: 'Starting the AI of your browser. The first time takes a few minutes.', fraction: null });
    return (share: number) => onProgress({ label: 'Getting the AI model of your browser. This happens once.', fraction: share });
};

/** Groups pieces that follow each other until a group is full. The size is in bytes. */
export const batchesOf = (segments: TextSegment[], size: number, most = 200): TextSegment[][] => {
    const batches: TextSegment[][] = [];
    let used = Infinity;
    for (const segment of segments) {
        const last = batches[batches.length - 1];
        const own = bytesOf(segment.text);
        if (last && used + own <= size && last.length < most) { last.push(segment); used += own; }
        else { batches.push([segment]); used = own; }
    }
    return batches;
};

export interface Translated {
    texts: Record<number, string>;
    /** Pieces that got no translation. */
    missing: number;
    /** First page that was not sent, when the document is too long. */
    cutAt: number | null;
    /** Why the rest is missing, when only a part could be translated. */
    stopped?: string;
}

// ---------------------------------------------------------------------------------------------
// Translate

export const startTranslator = (source: string, target: string, context: OperationContext): Promise<DeviceTranslator> => {
    const found = translatorApi();
    if (!found) return Promise.reject(new Error('This browser has no built-in translator.'));
    return startModel(found, { sourceLanguage: source, targetLanguage: target }, context.signal, starting(context));
};

export const translateOnDevice = async (translator: DeviceTranslator, { segments }: DocumentText, { signal, onProgress }: OperationContext): Promise<Translated> => {
    const texts: Record<number, string> = {};
    // Headers and table words return often; each needs only one translation.
    const known = new Map<string, string>();
    let missing = 0;
    for (const [index, { id, text }] of segments.entries()) {
        throwIfAborted(signal);
        if (index % 5 === 0) onProgress({ label: `Translating on this device, part ${index + 1} of ${segments.length}`, fraction: index / segments.length });
        let done = known.get(text);
        if (done === undefined) {
            try {
                done = await translator.translate(text, { signal });
                known.set(text, done);
            } catch (error) {
                if (signal?.aborted) throw error;
                missing += 1;
                continue;
            }
        }
        texts[id] = done;
    }
    if (segments.length > 0 && missing === segments.length) throw new Error('The translator of this browser could not read this text. Check the language of the document.');
    return { texts, missing, cutAt: null };
};

export const translateInCloud = async (target: string, { segments }: DocumentText, { signal, onProgress }: OperationContext): Promise<Translated> => {
    const texts: Record<number, string> = {};
    let size = 0;
    const chosen = segments.filter(({ text }) => { size += bytesOf(text); return size <= CLOUD_LIMIT.translate; });
    const batches = batchesOf(chosen, TRANSLATE_BATCH);
    let next = 0;
    let done = 0;
    let failure: Error | null = null;
    const report = () => onProgress({ label: `Translating, ${done} of ${batches.length} parts done`, fraction: done / batches.length });
    const work = async () => {
        while (next < batches.length) {
            const batch = batches[next];
            next += 1;
            try {
                const answer = await post<{ segments: { id: number; text: string }[] }>('/api/ai/translate', { target, segments: batch.map(({ id, text }) => ({ id, text })) }, signal);
                for (const { id, text } of answer.segments) texts[id] = text;
            } catch (error) {
                if (signal?.aborted) throw error;
                // Each part costs money: no more are sent, and what is there is kept.
                failure ??= error as Error;
                next = batches.length;
                return;
            }
            done += 1;
            report();
        }
    };
    report();
    await Promise.all(Array.from({ length: Math.min(4, batches.length) }, work));
    const stopped = failure as Error | null;
    if (stopped && done === 0) throw stopped;
    return {
        texts,
        missing: chosen.filter(({ id }) => !texts[id]).length,
        cutAt: chosen.length < segments.length ? segments[chosen.length].page + 1 : null,
        ...(stopped ? { stopped: stopped.message } : {}),
    };
};

// ---------------------------------------------------------------------------------------------
// Summarize

const pagesOf = ({ segments }: DocumentText): { page: number; text: string }[] => {
    const pages = new Map<number, string[]>();
    for (const { page, text } of segments) pages.set(page, [...(pages.get(page) ?? []), text]);
    return [...pages].map(([page, texts]) => ({ page: page + 1, text: texts.join('\n') }));
};

export const summarizeInCloud = async (length: SummaryLength, language: string, text: DocumentText, { signal, onProgress }: OperationContext): Promise<{ summary: Summary; cutAt: number | null }> => {
    let size = 0;
    const all = pagesOf(text);
    const pages = all.filter((page) => { size += bytesOf(page.text); return size <= CLOUD_LIMIT.summarize; });
    if (pages.length === 0) throw new Error('The first page alone is too long for the cloud.');
    onProgress({ label: 'Reading the document. Long ones take a minute.', fraction: null });
    const summary = await post<Summary>('/api/ai/summarize', { length, language, pages }, signal);
    return { summary, cutAt: pages.length < all.length ? all[pages.length].page : null };
};

const summarizerSettings = (type: SummarizerSettings['type'], length: SummaryLength, source: string | null, language: string): SummarizerSettings => {
    const own = source && SUMMARY_LANGUAGES.includes(source) ? source : 'en';
    return { type, format: 'plain-text', length, expectedInputLanguages: [own], outputLanguage: language === 'same' ? own : language };
};

export interface Summarizers { points: DeviceSummarizer; overview: DeviceSummarizer }

export const startSummarizers = async (length: SummaryLength, source: string | null, language: string, pageCount: number, context: OperationContext): Promise<Summarizers> => {
    const found = summarizerApi();
    if (!found) throw new Error('This browser has no built-in summarizer.');
    // Both are asked for at once, while the click still counts.
    const [points, overview] = await Promise.all([
        startModel(found, summarizerSettings('key-points', pageCount > 12 ? 'short' : length, source, language), context.signal, starting(context)),
        startModel(found, summarizerSettings('tldr', length, source, language), context.signal, starting(context)),
    ]);
    return { points, overview };
};

const DEVICE_PART = 10_000;
const bullets = (text: string): string[] => text.split('\n').map((line) => line.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim()).filter((line) => line.length > 1);

export const summarizeOnDevice = async ({ points, overview }: Summarizers, text: DocumentText, { signal, onProgress }: OperationContext): Promise<{ summary: Summary; cutAt: number | null }> => {
    // Small models read a few pages at a time; the pages of each part become the page numbers of its points.
    const parts: { pages: number[]; text: string }[] = [];
    for (const { page, text: words } of pagesOf(text)) {
        for (let at = 0; at < words.length; at += DEVICE_PART) {
            const piece = words.slice(at, at + DEVICE_PART);
            const last = parts[parts.length - 1];
            if (last && last.text.length + piece.length <= DEVICE_PART) { last.text += `\n${piece}`; if (!last.pages.includes(page)) last.pages.push(page); }
            else parts.push({ pages: [page], text: piece });
        }
    }
    const found: SummaryPoint[] = [];
    for (const [index, part] of parts.entries()) {
        throwIfAborted(signal);
        onProgress({ label: `Reading on this device, part ${index + 1} of ${parts.length}`, fraction: index / (parts.length + 1) });
        found.push(...bullets(await points.summarize(part.text, { signal })).map((line) => ({ text: line, pages: part.pages })));
    }
    onProgress({ label: 'Writing the overview', fraction: parts.length / (parts.length + 1) });
    const basis = parts.length === 1 ? parts[0].text : found.map((point) => point.text).join('\n').slice(0, DEVICE_PART);
    return { summary: { overview: bullets(await overview.summarize(basis, { signal })).join(' '), points: found }, cutAt: null };
};
