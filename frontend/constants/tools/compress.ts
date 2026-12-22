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
        'Compress, and see how much was saved.',
    ],
    faqs: [
        {
            question: 'How does it get smaller?',
            answer: 'Photos are stored at a lower resolution and the rest of the file is packed more tightly. Text and line drawings are not touched, so they stay sharp.',
        },
        {
            question: 'Why did my file hardly shrink?',
            answer: 'It probably holds mostly text and fonts, or was compressed before. Files with large photos and colour scans shrink the most.',
        },
        {
            question: 'Can I reach an exact limit, such as 1 MB?',
            answer: 'Type the size and the quality goes down step by step until the file fits. If it cannot fit without losing text, you are told how small it got.',
        },
    ],
    next: ['merge', 'protect', 'pdf-to-pdfa'],
};
