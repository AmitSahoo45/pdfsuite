import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const editTool: ToolDefinition = {
    id: 'edit',
    slug: 'edit-pdf',
    name: 'Edit PDF',
    short: 'Add text, images, shapes and drawings.',
    lead: 'Add text, images, shapes, highlights and drawings to any page, or change the text that is there.',
    seoTitle: 'Edit a PDF in your browser',
    seoDescription: 'Add text, images, shapes, highlights and drawings to a PDF. The file stays on your device until you download it.',
    keywords: ['add text', 'annotate', 'draw', 'highlight', 'whiteout', 'write on', 'type on', 'comment'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 100,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Pick a tool and place text, images or shapes.',
        'Download the edited file.',
    ],
    faqs: [
        {
            question: 'Can I change text that is already in the PDF?',
            answer: 'Yes. Click a line to replace it. It is written again in a similar font, so it can look slightly different from the original.',
        },
        {
            question: 'Is covering text with a shape safe?',
            answer: 'No. The text stays in the file underneath. Use Redact PDF to remove it.',
        },
    ],
    next: ['sign', 'forms', 'compress'],
};
