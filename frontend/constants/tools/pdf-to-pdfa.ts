import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pdfToPdfaTool: ToolDefinition = {
    id: 'pdf-to-pdfa',
    slug: 'pdf-to-pdfa',
    name: 'PDF to PDF/A',
    short: 'Prepare a file for long-term archiving.',
    lead: 'Convert to the ISO standard for archiving, which many courts, banks and public offices ask for.',
    seoTitle: 'Convert PDF to PDF/A for archiving',
    seoDescription: 'Convert PDF to PDF/A-2b in your browser: fonts embedded, colours described, scripts removed. The document never leaves your device.',
    keywords: ['archive', 'iso 19005', 'archival', 'long term', 'pdfa', 'court filing'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 10,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Convert it to PDF/A-2b.',
        'Read what was changed, and download the file.',
    ],
    faqs: [
        {
            question: 'Which PDF/A version do I get?',
            answer: 'PDF/A-2b, which keeps the look of the document for the long term. Other versions, such as PDF/A-1b or 3b, are not available here.',
        },
        {
            question: 'Is the result checked?',
            answer: 'The converter fixes what the standard does not allow, but it does not certify the file. If an office requires proof, test it with a validator such as veraPDF.',
        },
        {
            question: 'What happens to attached files?',
            answer: 'They are left out, and so is the XML data inside an e-invoice. The result tells you how many there were. Keep the original PDF as well.',
        },
        {
            question: 'Why did some pages turn into pictures?',
            answer: 'They use fonts that are missing from the file, or colours made for printing presses. Their text stays searchable.',
        },
    ],
    next: ['compress', 'merge'],
};
