import { languageName } from '@/constants/languages';

import { isConnectionProblem } from './connection';
import { guessLanguage } from './guessLanguage';
import { looksLikePdf } from './looksLikePdf';
import { hasLimits, openPdfjs } from './pdfjs';
import { unreadFacts, type FileFacts } from './suggestTools';

/** Pages that are looked at. Enough to tell a scan from a text, and fast for long files. */
const SAMPLE = 3;

const readPdf = async (file: File): Promise<FileFacts> => {
    const unread = unreadFacts(file);
    let doc: Awaited<ReturnType<typeof openPdfjs>>;
    try {
        doc = await openPdfjs(file);
    } catch (error) {
        // The file is not to blame when the reader did not arrive.
        if (isConnectionProblem(error)) return unread;
        return { ...unread, state: error instanceof Error && error.name === 'PasswordException' ? 'locked' : 'broken' };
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
            ...unread,
            state: await hasLimits(doc) ? 'limited' : 'fine',
            pages: doc.numPages,
            hasText: text.replace(/\s/g, '').length > 20,
            fields,
            language: language && language !== 'en' ? languageName(language) : null,
        };
    } catch {
        return { ...unread, state: 'broken' };
    } finally {
        await doc.destroy();
    }
};

export const readFacts = async (file: File): Promise<FileFacts> => {
    const unread = unreadFacts(file);
    if (unread.kind !== 'pdf') return { ...unread, state: file.size === 0 ? 'broken' : 'fine' };
    const facts = await readPdf(file);
    // No tool can save anything from a file that only has the name of a PDF.
    return facts.state === 'broken' && !(await looksLikePdf(file).catch(() => true)) ? { ...facts, kind: 'other' } : facts;
};
