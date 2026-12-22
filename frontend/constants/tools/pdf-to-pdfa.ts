import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pdfToPdfaTool: ToolDefinition = {
    id: 'pdf-to-pdfa',
    slug: 'pdf-to-pdfa',
    name: 'PDF to PDF/A',
    short: 'Prepare a file for long-term archiving.',
    lead: 'Convert to the ISO standard for archiving, which many courts, banks and public offices ask for.',
    seoTitle: 'Convert PDF to PDF/A for archiving',
    seoDescription: 'Convert PDF to PDF/A-2b, 3b or 1b in your browser, with a conformance report. The document never leaves your device.',
    keywords: ['archive', 'iso 19005', 'archival', 'long term', 'pdfa', 'court filing'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 10,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Choose the PDF/A version you were asked for.',
        'Download the file and its report.',
    ],
    faqs: [],
    next: ['compress', 'merge'],
};
