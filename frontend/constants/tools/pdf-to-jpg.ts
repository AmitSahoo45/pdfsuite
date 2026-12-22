import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pdfToJpgTool: ToolDefinition = {
    id: 'pdf-to-jpg',
    slug: 'pdf-to-jpg',
    name: 'PDF to JPG',
    short: 'Save pages as images, or pull out the pictures.',
    lead: 'Save each page as a JPG, PNG or WebP, or take out the original pictures inside the PDF.',
    seoTitle: 'Convert PDF to JPG or PNG',
    seoDescription: 'Turn PDF pages into JPG, PNG or WebP images at the resolution you choose, or extract embedded pictures. No upload.',
    keywords: ['image', 'png', 'webp', 'picture', 'photo', 'export pages', 'extract images'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Choose whole pages or only the pictures, and the quality.',
        'Download the images.',
    ],
    faqs: [],
    next: ['jpg-to-pdf', 'compress'],
};
