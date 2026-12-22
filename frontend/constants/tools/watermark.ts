import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const watermarkTool: ToolDefinition = {
    id: 'watermark',
    slug: 'watermark-pdf',
    name: 'Watermark PDF',
    short: 'Stamp text or a logo on every page.',
    lead: 'Stamp text or an image on your pages, and set its size, angle, opacity and position.',
    seoTitle: 'Add a watermark to a PDF',
    seoDescription: 'Add a text or image watermark to PDF pages with live preview. Choose position, angle and opacity. Runs in your browser.',
    keywords: ['stamp', 'logo', 'draft', 'confidential', 'brand', 'overlay'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add one or more PDFs.',
        'Write the text or add an image, and place it.',
        'Save the stamped files.',
    ],
    faqs: [
        {
            question: 'Can I use my logo?',
            answer: 'Yes. Choose an image and set its size, position and opacity. A PNG with a transparent background works best.',
        },
        {
            question: 'Can a watermark be removed again?',
            answer: 'With the right software, yes. It marks a document; it does not lock it. Use Protect PDF for that.',
        },
    ],
    next: ['protect', 'page-numbers', 'compress'],
};
