import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const compareTool: ToolDefinition = {
    id: 'compare',
    slug: 'compare-pdf',
    name: 'Compare PDF',
    short: 'See what changed between two versions.',
    lead: 'Put two versions side by side and see every word that was added, removed or changed.',
    seoTitle: 'Compare two PDF files',
    seoDescription: 'Compare two PDFs side by side and see every added, removed or changed word. Runs in your browser; both files stay with you.',
    keywords: ['diff', 'difference', 'changes', 'versions', 'contract review'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 2,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add the old and the new version.',
        'Go through the changes one by one.',
        'Download a report if you need one.',
    ],
    faqs: [
        {
            question: 'What does it find?',
            answer: 'Words that were added, removed or changed. It can also point out pictures, lines and colours that differ.',
        },
        {
            question: 'Can I compare two scans?',
            answer: 'Run OCR PDF on both first, so there is text to compare.',
        },
    ],
    next: ['merge', 'redact'],
};
