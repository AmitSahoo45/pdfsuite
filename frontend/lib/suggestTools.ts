import { TOOLS } from '@/constants/tools';
import type { ToolId } from '@/types/tool';

import { count, formatBytes } from './format';

export type FileKind = 'pdf' | 'image' | 'word' | 'excel' | 'powerpoint' | 'html' | 'other';

/** What a quick look at a file tells. Everything is read on the device. */
export interface FileFacts {
    kind: FileKind;
    size: number;
    state: 'fine' | 'locked' | 'limited' | 'broken';
    pages: number | null;
    /** False when the pages are pictures without text behind them. */
    hasText: boolean;
    fields: number;
    /** Name of the language when it is not English. */
    language: string | null;
}

export interface Suggestion {
    id: ToolId;
    reason: string;
}

const LIMIT = 6;
const MB = 1_048_576;
/** Common limit of mail services. */
const MAIL_LIMIT = 20 * MB;
const LARGE = 2 * MB;
/** Below this a smaller copy is not worth the trouble. */
const WORTH_SHRINKING = 300 * 1024;

const EXTENSIONS: [FileKind, ToolId][] = [['pdf', 'merge'], ['image', 'jpg-to-pdf'], ['word', 'word-to-pdf'], ['excel', 'excel-to-pdf'], ['powerpoint', 'powerpoint-to-pdf'], ['html', 'html-to-pdf']];

export const kindOf = ({ name, type }: { name: string; type: string }): FileKind => {
    const extension = `.${name.split('.').pop()?.toLowerCase() ?? ''}`;
    const found = EXTENSIONS.find(([, id]) => Object.values(TOOLS[id].accept).some((list) => list.includes(extension)))
        ?? EXTENSIONS.find(([, id]) => Object.keys(TOOLS[id].accept).some((mime) => mime === type || (mime.endsWith('/*') && type.startsWith(mime.slice(0, -1)))));
    return found?.[0] ?? 'other';
};

/** What is known of a file without a look into it. */
export const unreadFacts = (file: File): FileFacts => ({ kind: kindOf(file), size: file.size, state: 'fine', pages: null, hasText: true, fields: 0, language: null });

const forOnePdf = ({ size, state, pages, hasText, fields, language }: FileFacts): Suggestion[] => {
    if (state === 'broken') return [{ id: 'repair', reason: 'It does not open, but pages can often be saved' }];
    if (state === 'locked') return [{ id: 'unlock', reason: 'It has a password. With it you can save a copy without one' }];
    const long = (pages ?? 1) > 1;
    const list: (Suggestion | false)[] = [
        state === 'limited' && { id: 'unlock', reason: 'Printing, copying or editing is blocked in this file' },
        !hasText && { id: 'ocr', reason: 'Its pages are pictures, so nothing can be searched or copied yet' },
        fields > 0 && { id: 'forms', reason: `It has ${count(fields, 'field')} to fill in` },
        size > LARGE && { id: 'compress', reason: size > MAIL_LIMIT ? `${formatBytes(size)} is too large for most mail services` : `${formatBytes(size)} may shrink a lot` },
        hasText && language !== null && { id: 'translate', reason: `It is written in ${language}` },
        long && { id: 'organize', reason: `Move, turn or delete any of its ${pages} pages` },
        { id: 'edit', reason: 'Change text, or add notes and pictures' },
        { id: 'sign', reason: 'Draw, type or photograph your signature' },
        size >= WORTH_SHRINKING && size <= LARGE && { id: 'compress', reason: `See if it gets smaller than ${formatBytes(size)}` },
        hasText && { id: 'pdf-to-word', reason: 'Get a document you can edit' },
        long && { id: 'split', reason: 'Take some of its pages out' },
        hasText && (pages ?? 0) > 4 && { id: 'summarize', reason: `The main points of ${pages} pages` },
    ];
    return list.filter((item): item is Suggestion => item !== false);
};

const forManyPdfs = (files: FileFacts[]): Suggestion[] => {
    const amount = files.length;
    const locked = files.filter(({ state }) => state === 'locked' || state === 'limited').length;
    const broken = files.filter(({ state }) => state === 'broken').length;
    const pictures = files.filter(({ state, hasText }) => state === 'fine' && !hasText).length;
    const size = files.reduce((sum, file) => sum + file.size, 0);
    const list: (Suggestion | false)[] = [
        locked === amount && { id: 'unlock', reason: `All ${amount} are locked` },
        broken > 0 && { id: 'repair', reason: `${count(broken, 'file does', 'files do')} not open` },
        { id: 'merge', reason: `Put all ${amount} in one PDF, in the order you like` },
        amount === 2 && { id: 'compare', reason: 'See what changed from one to the other' },
        pictures > 0 && { id: 'ocr', reason: `${count(pictures, 'file has', 'files have')} pictures of pages without text` },
        { id: 'compress', reason: `${formatBytes(size)} together. Shrink them all at once` },
        locked > 0 && locked < amount && { id: 'unlock', reason: `${locked} of ${amount} are locked` },
        { id: 'protect', reason: 'Put one password on all of them' },
        { id: 'watermark', reason: 'Stamp the same text or logo on each' },
        { id: 'pdf-to-jpg', reason: 'Turn every page into an image' },
    ];
    return list.filter((item): item is Suggestion => item !== false);
};

const forKind = (kind: FileKind, files: FileFacts[]): Suggestion[] => {
    const many = files.length > 1;
    if (kind === 'pdf') return many ? forManyPdfs(files) : forOnePdf(files[0]);
    if (kind === 'image') return [
        { id: 'jpg-to-pdf', reason: many ? `Put ${files.length} pictures in one PDF` : 'Put the picture on a page' },
        { id: 'scan-to-pdf', reason: 'Straightens, crops and cleans photos of paper' },
    ];
    if (kind === 'word') return [{ id: 'word-to-pdf', reason: 'Looks the same on every device' }];
    if (kind === 'excel') return [{ id: 'excel-to-pdf', reason: 'With all columns on the page' }];
    if (kind === 'powerpoint') return [{ id: 'powerpoint-to-pdf', reason: 'One page for each slide' }];
    if (kind === 'html') return [{ id: 'html-to-pdf', reason: 'Print the page to a PDF' }];
    return [];
};

const NAMES: Record<FileKind, string> = { pdf: 'PDF', image: 'picture', word: 'Word file', excel: 'spreadsheet', powerpoint: 'presentation', html: 'HTML file', other: 'file' };

/** Says which of several files a reason is about. */
const naming = (kind: FileKind, amount: number, reason: string) => `For the ${NAMES[kind]}${amount > 1 ? 's' : ''}: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`;

/** Tools that fit the files, with the reason. The first one fits best. */
export const suggestTools = (files: FileFacts[]): Suggestion[] => {
    const kinds = new Map<FileKind, FileFacts[]>();
    files.forEach((file) => kinds.set(file.kind, [...(kinds.get(file.kind) ?? []), file]));
    if (kinds.size === 1) return forKind(files[0].kind, files).slice(0, LIMIT);
    const known = [...kinds].filter(([kind]) => kind !== 'other');
    // With several kinds of file, each kind gets its best tools.
    const each = known.length > 1 ? 2 : LIMIT;
    return known.flatMap(([kind, members]) => forKind(kind, members).slice(0, each).map(({ id, reason }) => ({ id, reason: naming(kind, members.length, reason) }))).slice(0, LIMIT);
};
