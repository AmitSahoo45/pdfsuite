import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const translateTool: ToolDefinition = {
    id: 'translate',
    slug: 'translate-pdf',
    name: 'Translate PDF',
    short: 'Read a document in another language.',
    lead: 'Translate a document and keep its layout, or read both languages side by side.',
    seoTitle: 'Translate a PDF and keep its layout',
    seoDescription: 'Translate PDFs into Hindi, Spanish, French and more while keeping the layout. Uses your browser’s AI when available.',
    keywords: ['language', 'hindi', 'english', 'spanish', 'translation', 'ai'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 100,
    runsOn: 'device-or-cloud',
    steps: [
        'Add a PDF.',
        'Choose the language you want.',
        'Download the translated PDF.',
    ],
    faqs: [],
    next: ['summarize', 'pdf-to-word'],
};
