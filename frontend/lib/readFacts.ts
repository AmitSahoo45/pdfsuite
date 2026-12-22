import { languageName } from '@/constants/languages';

import { guessLanguage } from './guessLanguage';
import { readTrailerEncryption } from './pdfEncryption';
import { openPdfjs } from './pdfjs';
import { kindOf, type FileFacts } from './suggestTools';

/** Pages that are looked at. Enough to tell a scan from a text, and fast for long files. */
const SAMPLE = 3;

const readPdf = async (file: File): Promise<Omit<FileFacts, 'kind' | 'size'>> => {
    const nothing = { pages: null, hasText: true, fields: 0, language: null };
    const bytes = new Uint8Array(await file.arrayBuffer());
    let doc: Awaited<ReturnType<typeof openPdfjs>>;
    try {
        doc = await openPdfjs(bytes);
    } catch (error) {
        return { ...nothing, state: error instanceof Error && error.name === 'PasswordException' ? 'locked' : 'broken' };
    }
    try {
        let text = '';
        for (let index = 1; index <= Math.min(SAMPLE, doc.numPages); index += 1) {
            const { items } = await (await doc.getPage(index)).getTextContent();
            text += items.map((item) => ('str' in item ? item.str : '')).join(' ');
        }
        const fields = Object.values(await doc.getFieldObjects().catch(() => null) ?? {}).filter(([first]) => first && (first as { type?: string }).type !== 'button').length;
        const language = guessLanguage(text);
        return {
            state: readTrailerEncryption(bytes) === true ? 'limited' : 'fine',
            pages: doc.numPages,
            hasText: text.replace(/\s/g, '').length > 20,
            fields,
            language: language && language !== 'en' ? languageName(language) : null,
        };
    } catch {
        return { ...nothing, state: 'broken' };
    } finally {
        await doc.destroy();
    }
};

export const readFacts = async (file: File): Promise<FileFacts> => {
    const kind = kindOf(file);
    const base = { kind, size: file.size };
    if (file.size === 0) return { ...base, state: 'broken', pages: null, hasText: false, fields: 0, language: null };
    return kind === 'pdf' ? { ...base, ...await readPdf(file) } : { ...base, state: 'fine', pages: null, hasText: true, fields: 0, language: null };
};
