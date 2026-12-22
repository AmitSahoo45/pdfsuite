import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pdfToPowerpointTool: ToolDefinition = {
    id: 'pdf-to-powerpoint',
    slug: 'pdf-to-powerpoint',
    name: 'PDF to PowerPoint',
    short: 'One slide per page, with text you can edit.',
    lead: 'Turn each page into a slide with text you can edit, over its pictures and shapes.',
    seoTitle: 'Convert PDF to PowerPoint (PPTX)',
    seoDescription: 'Convert PDF pages to editable PowerPoint slides in your browser. Text can be edited, and everything stays where it was. No upload.',
    keywords: ['pptx', 'ppt', 'slides', 'presentation', 'keynote', 'google slides'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 10,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Choose editable slides or exact pictures of the pages.',
        'Download the PPTX file.',
    ],
    faqs: [
        {
            question: 'What can I edit on the slides?',
            answer: 'The text. Pictures, lines and backgrounds become one image behind it, so everything stays in place.',
        },
        {
            question: 'What if a slide has to look exactly the same?',
            answer: 'Choose “Exact picture”. Each page becomes one image that fills the slide.',
        },
    ],
    next: ['powerpoint-to-pdf', 'pdf-to-jpg'],
};
