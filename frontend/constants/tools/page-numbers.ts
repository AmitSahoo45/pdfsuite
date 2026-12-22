import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pageNumbersTool: ToolDefinition = {
    id: 'page-numbers',
    slug: 'page-numbers',
    name: 'Page numbers',
    short: 'Number the pages, where and how you want.',
    lead: 'Add page numbers in any position, style and starting number, with a live preview.',
    seoTitle: 'Add page numbers to a PDF',
    seoDescription: 'Add page numbers to a PDF with your choice of position, format, size and start number. Free, in your browser, no upload.',
    keywords: ['numbering', 'pagination', 'folio', 'bates', 'page x of y'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Pick the position, format and pages to number.',
        'Check the preview and save.',
    ],
    faqs: [
        {
            question: 'Can I leave out the cover page?',
            answer: 'Yes. Type the pages that should get a number, such as 2-20, and choose the number to start with.',
        },
        {
            question: 'Which styles are there?',
            answer: '1, 2, 3, Roman numerals and letters, with your own words around them, such as “Page 3 of 12”.',
        },
    ],
    next: ['watermark', 'protect', 'compress'],
};
