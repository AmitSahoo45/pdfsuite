import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_WORD } from './accept';

export const wordToPdfTool: ToolDefinition = {
    id: 'word-to-pdf',
    slug: 'word-to-pdf',
    name: 'Word to PDF',
    short: 'Turn DOCX, DOC, ODT and RTF into PDF.',
    lead: 'Turn Word documents into PDFs that look the same everywhere. The conversion runs on your device.',
    seoTitle: 'Convert Word to PDF',
    seoDescription: 'Convert DOCX, DOC, ODT, RTF and TXT to PDF in your browser. The document is converted on your device and never uploaded.',
    keywords: ['docx', 'doc', 'odt', 'rtf', 'document', 'libreoffice', 'google docs'],
    accept: ACCEPT_WORD,
    inputNoun: 'Word files',
    maxFiles: 20,
    maxFileSizeMB: 100,
    runsOn: 'device',
    steps: [
        'Add your documents.',
        'The first time, wait for the converter to download.',
        'Download the PDFs.',
    ],
    faqs: [],
    next: ['merge', 'compress', 'protect', 'sign'],
};
