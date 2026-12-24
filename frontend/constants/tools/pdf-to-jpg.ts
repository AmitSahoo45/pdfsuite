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
    keywords: ['image', 'png', 'webp', 'picture', 'export pages', 'extract images'],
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
    faqs: [
        {
            question: 'Which resolution should I choose?',
            answer: '150 dpi is good for screens, and 300 dpi for printing.',
        },
        {
            question: 'What is the difference between pages and photos?',
            answer: '“Pages as images” makes one picture of each page. “Photos in the PDF” takes out the pictures that were put into the file. Photos keep the format they have, usually JPG. All other pictures, such as screenshots, are saved as PNG.',
        },
    ],
    next: ['jpg-to-pdf', 'compress'],
};
