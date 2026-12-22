import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const splitTool: ToolDefinition = {
    id: 'split',
    slug: 'split-pdf',
    name: 'Split PDF',
    short: 'Cut one PDF into several, by page or by range.',
    lead: 'Cut a PDF into separate files: by ranges, every few pages, or one file per page.',
    seoTitle: 'Split a PDF into separate files',
    seoDescription: 'Split a PDF by page ranges, every N pages or into single pages. It runs in your browser, so the file is never uploaded.',
    keywords: ['separate', 'extract pages', 'cut', 'divide', 'break apart', 'page range'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Choose ranges, single pages or a fixed number of pages.',
        'Split, then download the files one by one or as a ZIP.',
    ],
    faqs: [],
    next: ['merge', 'compress', 'organize'],
};
