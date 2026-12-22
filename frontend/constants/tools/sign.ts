import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const signTool: ToolDefinition = {
    id: 'sign',
    slug: 'sign-pdf',
    name: 'Sign PDF',
    short: 'Draw, type or upload your signature.',
    lead: 'Draw, type or upload your signature, place it where it belongs, and add the date or your initials.',
    seoTitle: 'Sign a PDF online without uploading it',
    seoDescription: 'Sign PDFs by drawing, typing or uploading a signature, or with a digital certificate. The document stays on your device.',
    keywords: ['signature', 'e-sign', 'esign', 'initials', 'autograph', 'certificate', 'contract'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 100,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Draw, type or upload your signature.',
        'Place it and download the signed file.',
    ],
    faqs: [],
    next: ['protect', 'compress', 'merge'],
};
