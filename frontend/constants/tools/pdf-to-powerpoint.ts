import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pdfToPowerpointTool: ToolDefinition = {
    id: 'pdf-to-powerpoint',
    slug: 'pdf-to-powerpoint',
    name: 'PDF to PowerPoint',
    short: 'One slide per page, with text you can edit.',
    lead: 'Turn each page into a slide with editable text, pictures and shapes where they were.',
    seoTitle: 'Convert PDF to PowerPoint (PPTX)',
    seoDescription: 'Convert PDF pages to editable PowerPoint slides in your browser. Text, images and shapes stay where they were. No upload.',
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
    faqs: [],
    next: ['powerpoint-to-pdf', 'pdf-to-jpg'],
};
