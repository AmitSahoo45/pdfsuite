import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const editTool: ToolDefinition = {
    id: 'edit',
    slug: 'edit-pdf',
    name: 'Edit PDF',
    short: 'Add text, images, shapes and drawings.',
    lead: 'Add text, images, shapes, highlights and drawings on top of any page.',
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
    faqs: [],
    next: ['sign', 'forms', 'compress'],
};
