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
    faqs: [
        {
            question: 'What ways are there to split a PDF?',
            answer: 'By page ranges, every few pages, one file per page, only the pages you click, or into parts that stay below a file size.',
        },
        {
            question: 'Does splitting lower the quality?',
            answer: 'No. Pages are copied as they are, so text and pictures stay the same.',
        },
        {
            question: 'How do I make parts small enough for email?',
            answer: 'Choose “By file size” and type the largest size you can send. A single page that is larger than that on its own stays in one part, and you are told about it.',
        },
    ],
    next: ['merge', 'compress', 'organize'],
};
