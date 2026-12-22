import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const unlockTool: ToolDefinition = {
    id: 'unlock',
    slug: 'unlock-pdf',
    name: 'Unlock PDF',
    short: 'Remove a password or restrictions you have the right to remove.',
    lead: 'Remove the password from a PDF you can open, or lift its printing and editing restrictions.',
    seoTitle: 'Unlock a PDF and remove its password',
    seoDescription: 'Remove a known password or editing restrictions from a PDF in your browser. Neither the file nor the password is uploaded.',
    keywords: ['remove password', 'decrypt', 'restrictions', 'cannot print', 'cannot edit', 'locked'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add the locked PDF.',
        'Type its password if it asks for one.',
        'Download the unlocked copy.',
    ],
    faqs: [
        {
            question: 'Can it open a PDF when I do not know the password?',
            answer: 'No. You need the password to open the file. Limits on printing, copying or editing can be lifted without one.',
        },
        {
            question: 'Am I allowed to do this?',
            answer: 'Only with files that are yours or that you have permission to change.',
        },
    ],
    next: ['edit', 'compress', 'pdf-to-word'],
};
