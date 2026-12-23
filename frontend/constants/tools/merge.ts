import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const mergeTool: ToolDefinition = {
    id: 'merge',
    slug: 'merge-pdf',
    name: 'Merge PDF',
    short: 'Join files into one PDF, in the order you choose.',
    lead: 'Join several PDFs into one file. Drag them into order, turn the ones that came in sideways, and save.',
    seoTitle: 'Merge PDF files in your browser',
    seoDescription: 'Combine PDFs into one file without uploading them. Reorder, rotate and merge on your own device, free and without an account.',
    keywords: ['combine', 'join', 'append', 'add together', 'one file', 'binder'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 50,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add two or more PDFs.',
        'Drag them into the order you want.',
        'Merge, then download the single file.',
    ],
    faqs: [
        {
            question: 'How many PDFs can I join at once?',
            answer: 'Up to 50 files of up to 200 MB each. Very large jobs also depend on the memory of your device.',
        },
        {
            question: 'Can I find the original files again in the result?',
            answer: 'Yes. Each file gets its own bookmark in the merged PDF. You can turn that off.',
        },
        {
            question: 'What about files with a password?',
            answer: 'Type the password on the file card and the file is joined like the others. The merged PDF has no password; use Protect PDF to add one.',
        },
    ],
    next: ['compress', 'page-numbers', 'organize', 'protect'],
};
