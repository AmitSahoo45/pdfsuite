import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const repairTool: ToolDefinition = {
    id: 'repair',
    slug: 'repair-pdf',
    name: 'Repair PDF',
    short: 'Recover pages from a damaged file.',
    lead: 'Rebuild a PDF that will not open. You see what was recovered before you download it.',
    seoTitle: 'Repair a damaged or corrupt PDF',
    seoDescription: 'Rebuild broken PDF files and recover their pages in your browser. See what could be recovered before you download.',
    keywords: ['corrupt', 'broken', 'damaged', 'fix', 'recover', 'cannot open', 'won\'t open'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 10,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add the PDF that will not open.',
        'We rebuild its structure and check every page.',
        'Download the repaired file.',
    ],
    faqs: [
        {
            question: 'Which damage can be repaired?',
            answer: 'Broken indexes, cut-off downloads and extra data before or after the file. Pages whose content is missing cannot be brought back.',
        },
        {
            question: 'What does “saved as pictures” mean?',
            answer: 'The structure was beyond repair, but the pages could still be drawn. They look right, but their text cannot be selected. OCR PDF makes it selectable again.',
        },
    ],
    next: ['compress', 'organize', 'pdf-to-pdfa'],
};
