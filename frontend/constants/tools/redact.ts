import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const redactTool: ToolDefinition = {
    id: 'redact',
    slug: 'redact-pdf',
    name: 'Redact PDF',
    short: 'Remove private text and images for good.',
    lead: 'Black out names, numbers and pictures. What you cover is removed from the file, not just hidden.',
    seoTitle: 'Redact a PDF permanently',
    seoDescription: 'Permanently remove sensitive text and images from a PDF. Search for names, emails or numbers, or draw boxes. Runs on your device.',
    keywords: ['black out', 'censor', 'hide', 'remove text', 'sensitive', 'confidential', 'anonymize'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Search for text or draw over what has to go.',
        'Apply, and download a file without it.',
    ],
    faqs: [],
    next: ['protect', 'compress', 'compare'],
};
