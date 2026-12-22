import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const cropTool: ToolDefinition = {
    id: 'crop',
    slug: 'crop-pdf',
    name: 'Crop PDF',
    short: 'Trim margins or keep only part of a page.',
    lead: 'Trim white margins or keep just the part of the page you need, on one page or on all of them.',
    seoTitle: 'Crop PDF pages and trim margins',
    seoDescription: 'Crop PDF pages visually or trim white margins automatically. Works in your browser without uploading the document.',
    keywords: ['trim', 'margins', 'cut edges', 'resize page', 'white space'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Draw the area to keep, or trim the margins automatically.',
        'Apply it to one page or all pages, and save.',
    ],
    faqs: [],
    next: ['organize', 'compress', 'pdf-to-jpg'],
};
