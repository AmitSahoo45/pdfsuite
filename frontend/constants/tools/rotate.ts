import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const rotateTool: ToolDefinition = {
    id: 'rotate',
    slug: 'rotate-pdf',
    name: 'Rotate PDF',
    short: 'Turn sideways pages the right way up.',
    lead: 'Turn every page, or only the ones that are sideways, in one file or many at once.',
    seoTitle: 'Rotate PDF pages and save them',
    seoDescription: 'Rotate all pages or selected pages of one or many PDFs. The rotation is saved in the file, and nothing is uploaded.',
    keywords: ['turn', 'sideways', 'upside down', 'landscape', 'portrait', 'orientation'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 50,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add one or more PDFs.',
        'Choose which pages to turn, and which way.',
        'Save the files.',
    ],
    faqs: [
        {
            question: 'Can I turn only some pages?',
            answer: 'Yes. Click single pages, type a range, or turn only the upright or only the wide ones.',
        },
        {
            question: 'Does the turn stay when I send the file?',
            answer: 'Yes. It is saved in the PDF, so every viewer shows the page the same way.',
        },
    ],
    next: ['organize', 'merge', 'compress'],
};
