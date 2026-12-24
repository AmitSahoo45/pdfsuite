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
    faqs: [
        {
            question: 'Can someone uncover the text again?',
            answer: 'No. Pages with a box are saved as new pictures with the box already in them, and the covered text is left out of the file. We then look through the pages, form answers, links and comments of the result again. If a searched word turns up, or text under a box, nothing is saved.',
        },
        {
            question: 'Can I still search the rest of the page?',
            answer: 'Yes. The words you did not cover stay searchable and can be copied. Form fields, links and text that runs sideways or downwards only stay as part of the picture.',
        },
        {
            question: 'What else is removed?',
            answer: 'Title, author, comments, attachments and other hidden data, unless you turn that off. A digital signature goes as well, because it no longer fits the changed file. Its picture stays on the page unless you cover it. Always read through the result before you send it.',
        },
    ],
    next: ['protect', 'compress', 'compare'],
};
