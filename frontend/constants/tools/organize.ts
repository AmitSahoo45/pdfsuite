import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const organizeTool: ToolDefinition = {
    id: 'organize',
    slug: 'organize-pdf',
    name: 'Organize PDF',
    short: 'Reorder, delete, copy, turn and insert pages.',
    lead: 'See every page at once. Drag pages into order, delete, duplicate or turn them, and insert pages from other files.',
    seoTitle: 'Reorder, delete and insert PDF pages',
    seoDescription: 'Rearrange PDF pages by dragging them. Delete, duplicate, rotate and insert pages in your browser, without uploading the file.',
    keywords: ['reorder', 'sort pages', 'delete pages', 'remove pages', 'rearrange', 'insert page', 'duplicate page'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF to see all of its pages.',
        'Drag, delete, copy, turn or insert pages.',
        'Save the new version.',
    ],
    faqs: [
        {
            question: 'Can I add pages from another PDF?',
            answer: 'Yes. Add more files and drag their pages to where they belong. You can also insert empty pages.',
        },
        {
            question: 'Is my original file changed?',
            answer: 'No. You download a new version, and the file you opened stays as it was.',
        },
    ],
    next: ['page-numbers', 'compress', 'rotate'],
};
