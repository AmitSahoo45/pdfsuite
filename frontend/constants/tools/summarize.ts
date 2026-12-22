import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const summarizeTool: ToolDefinition = {
    id: 'summarize',
    slug: 'summarize-pdf',
    name: 'Summarize PDF',
    short: 'Get the key points of a long document.',
    lead: 'Get the main points of a long document, with the pages they came from.',
    seoTitle: 'Summarize a PDF with AI',
    seoDescription: 'Summarize long PDFs into key points with page references. Uses the AI in your browser when it has one, and asks before using the cloud.',
    keywords: ['summary', 'ai', 'key points', 'tldr', 'abstract', 'shorten'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 100,
    runsOn: 'device-or-cloud',
    steps: [
        'Add a PDF.',
        'Choose the length of the summary.',
        'Copy it, or follow the page links.',
    ],
    faqs: [],
    next: ['translate', 'pdf-to-markdown'],
};
