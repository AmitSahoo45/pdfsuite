import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const formsTool: ToolDefinition = {
    id: 'forms',
    slug: 'pdf-forms',
    name: 'PDF forms',
    short: 'Fill in a form, or make a PDF fillable.',
    lead: 'Fill in form fields and save them, or add text boxes, ticks and lists to a PDF that has none.',
    seoTitle: 'Fill in and create PDF forms',
    seoDescription: 'Fill PDF forms or make any PDF fillable with text fields, checkboxes and lists. Runs in your browser, with no upload.',
    keywords: ['fill', 'fillable', 'form fields', 'checkbox', 'application form', 'acroform', 'text field'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 100,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Fill in its fields, or add new ones.',
        'Save it as a form or as a finished document.',
    ],
    faqs: [
        {
            question: 'What if my PDF has no fields to fill in?',
            answer: 'Add text boxes, ticks, choices and lists yourself, or use Edit PDF to write on the page.',
        },
        {
            question: 'Can I stop others from changing my answers?',
            answer: 'Turn on “Lock the answers”. The form becomes normal page content.',
        },
        {
            question: 'Why does it refuse some government forms?',
            answer: 'Some of them are made with Adobe LiveCycle (XFA) and have no normal form fields. Open those in Adobe Acrobat.',
        },
    ],
    next: ['sign', 'protect', 'compress'],
};
