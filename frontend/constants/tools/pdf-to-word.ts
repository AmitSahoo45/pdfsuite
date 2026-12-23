import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pdfToWordTool: ToolDefinition = {
    id: 'pdf-to-word',
    slug: 'pdf-to-word',
    name: 'PDF to Word',
    short: 'Get an editable DOCX with real paragraphs and tables.',
    lead: 'Turn a PDF into a Word document you can edit, with its paragraphs, tables, lists and pictures.',
    seoTitle: 'Convert PDF to Word (DOCX)',
    seoDescription: 'Convert PDF to an editable Word document with real paragraphs, headings and tables. It runs in your browser, with no upload.',
    keywords: ['docx', 'doc', 'editable', 'word document', 'google docs'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 10,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Choose how to treat the layout.',
        'Download the DOCX file.',
    ],
    faqs: [
        {
            question: 'Will it look exactly like the PDF?',
            answer: 'Paragraphs, headings, tables, lists and pictures are rebuilt so that you can edit them. Simple documents come very close; brochures with many columns and layers need some tidying up.',
        },
        {
            question: 'Can I convert a scan?',
            answer: 'Run OCR PDF on it first. That gives the scan the text a Word file is made from.',
        },
    ],
    next: ['word-to-pdf', 'pdf-to-markdown', 'translate'],
};
