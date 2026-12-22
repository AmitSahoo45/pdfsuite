import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const mergeTool: ToolDefinition = {
    id: 'merge',
    slug: 'merge-pdf',
    name: 'Merge PDF',
    short: 'Join files into one PDF, in the order you choose.',
    lead: 'Join several PDFs into one file. Drag them into order, turn the ones that came in sideways, and save.',
    seoTitle: 'Merge PDF files in your browser',
    seoDescription: 'Combine PDFs into one file without uploading them. Reorder, rotate and merge on your own device, free and without an account.',
    keywords: ['combine', 'join', 'append', 'add together', 'one file', 'binder'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 50,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add two or more PDFs.',
        'Drag them into the order you want.',
        'Merge, then download the single file.',
    ],
    faqs: [],
    next: ['compress', 'page-numbers', 'organize', 'protect'],
};
