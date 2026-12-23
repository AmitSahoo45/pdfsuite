import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_POWERPOINT } from './accept';

export const powerpointToPdfTool: ToolDefinition = {
    id: 'powerpoint-to-pdf',
    slug: 'powerpoint-to-pdf',
    name: 'PowerPoint to PDF',
    short: 'Turn PPTX, PPT and ODP slides into PDF.',
    lead: 'Turn presentations into PDFs that anyone can open. The conversion runs on your device.',
    seoTitle: 'Convert PowerPoint to PDF',
    seoDescription: 'Convert PPTX, PPT and ODP presentations to PDF in your browser. The slides are converted on your device and never uploaded.',
    keywords: ['pptx', 'ppt', 'odp', 'slides', 'presentation'],
    accept: ACCEPT_POWERPOINT,
    inputNoun: 'presentations',
    maxFiles: 20,
    maxFileSizeMB: 100,
    runsOn: 'device',
    steps: [
        'Add your presentations.',
        'The first time, wait for the converter to download.',
        'Download the PDFs.',
    ],
    faqs: [
        {
            question: 'Are animations kept?',
            answer: 'No. A PDF shows each slide once, as it looks with everything on it.',
        },
        {
            question: 'Can I include my speaker notes?',
            answer: 'Yes. Turn on “Add pages with the speaker notes”.',
        },
        {
            question: 'Why is there a download the first time?',
            answer: 'The converter is LibreOffice, which runs in your browser. It is about 80 MB, and your browser keeps it for next time.',
        },
    ],
    next: ['merge', 'compress', 'protect'],
};
