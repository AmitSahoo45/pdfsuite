import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const translateTool: ToolDefinition = {
    id: 'translate',
    slug: 'translate-pdf',
    name: 'Translate PDF',
    short: 'Read a document in another language.',
    lead: 'Translate a document and keep its layout, or get each page followed by its translation.',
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
    faqs: [
        {
            question: 'Does my document leave my device?',
            answer: 'Not when the translator in your browser does the work. If your browser has none, you can choose the cloud. Only then the text goes to an AI provider through our server. We keep nothing; the provider may store it for a limited time, up to 30 days, but does not train on it.',
        },
        {
            question: 'Can I use it for official documents?',
            answer: 'An AI translates the text and makes mistakes. For contracts or public offices, have a person check it or order a certified translation.',
        },
    ],
    next: ['summarize', 'pdf-to-word'],
};
