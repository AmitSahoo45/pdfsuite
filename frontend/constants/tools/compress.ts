import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const compressTool: ToolDefinition = {
    id: 'compress',
    slug: 'compress-pdf',
    name: 'Compress PDF',
    short: 'Make a PDF smaller and keep it readable.',
    lead: 'Make PDFs small enough to email or upload. Pick how far to go, or name the size you need.',
    seoTitle: 'Compress PDF files without uploading them',
    seoDescription: 'Reduce PDF file size in your browser. Choose a compression level or a target size and keep text sharp. Nothing is uploaded.',
    keywords: ['reduce size', 'smaller', 'shrink', 'make it smaller', 'email size', 'optimize', 'kb', 'mb'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add one or more PDFs.',
        'Choose a level, or type the size you need.',
        'Compress and compare before and after.',
    ],
    faqs: [],
    next: ['merge', 'protect', 'pdf-to-pdfa'],
};
