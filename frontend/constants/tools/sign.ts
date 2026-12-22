import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const signTool: ToolDefinition = {
    id: 'sign',
    slug: 'sign-pdf',
    name: 'Sign PDF',
    short: 'Draw, type or upload your signature.',
    lead: 'Draw, type or upload your signature, place it where it belongs, and add the date or your initials.',
    seoTitle: 'Sign a PDF online without uploading it',
    seoDescription: 'Sign PDFs by drawing, typing or uploading a signature, and add the date. The document stays on your device.',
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
    faqs: [
        {
            question: 'Is this signature legally valid?',
            answer: 'It puts a picture of your signature on the page, which is enough for many everyday agreements. It is not a certificate-based digital signature, which some contracts and offices require.',
        },
        {
            question: 'Is my signature stored?',
            answer: 'Only if you ask for it, and then only in this browser. You can delete it at any time.',
        },
    ],
    next: ['protect', 'compress', 'merge'],
};
