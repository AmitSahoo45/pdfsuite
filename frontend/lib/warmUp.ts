import type { JobId } from '@/types/operation';
import type { ToolDefinition, ToolId } from '@/types/tool';

import { savesData } from './offline';
import { loadCanvas, loadFormReader, loadLetters, loadReader, loadScanner, loadTextLines } from './reader';
import { warmOperation } from './runOperation';

/** The first job of tools that are not a job themselves. */
const FIRST_JOB: Partial<Record<ToolId, JobId>> = { summarize: 'document-text', translate: 'document-text' };

/** What a screen needs besides pages. */
const EXTRA: Partial<Record<ToolId, () => Promise<unknown>>> = { edit: loadTextLines, forms: loadFormReader, redact: loadLetters, 'scan-to-pdf': loadScanner };

const quietly = (work: (Promise<unknown> | undefined)[]) => { void Promise.all(work).catch(() => { /* fetched again when it is needed, with a message if that fails too */ }); };

const reader = () => [loadCanvas(), loadReader().then(({ warmPdfjs }) => warmPdfjs())];

/** Gets the code and engines of a tool while someone still picks a file, so that adding it and pressing the button start at once. */
export const warmTool = ({ id, accept }: Pick<ToolDefinition, 'id' | 'accept'>): void => {
    if (savesData()) return;
    const types = Object.keys(accept);
    quietly([
        ...(types.includes('application/pdf') ? reader() : []),
        ...(types.some((type) => type.startsWith('image/')) ? [import('./imagePrepare')] : []),
        EXTRA[id]?.(),
    ]);
    warmOperation(FIRST_JOB[id] ?? id as JobId);
};

/** The same on the home page: what reads dropped files, and the screen that most tools share. */
export const warmHome = (): void => {
    if (savesData()) return;
    quietly([import('./readFacts'), ...reader(), import('@/components/tool/ToolClient').then(({ loadSimple }) => loadSimple())]);
};
