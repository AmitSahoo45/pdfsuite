import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const ocrTool: ToolDefinition = {
    id: 'ocr',
    slug: 'ocr-pdf',
    name: 'OCR PDF',
    short: 'Make scanned pages searchable and selectable.',
    lead: 'Turn scans into PDFs you can search, select and copy from. The pages keep looking exactly the same.',
    seoTitle: 'OCR a scanned PDF in your browser',
    seoDescription: 'Make scanned PDFs searchable in English, Hindi and many other languages. Text recognition runs on your device, with no upload.',
    keywords: ['scan', 'searchable', 'recognize text', 'text recognition', 'select text', 'copy text', 'image to text'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 10,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a scanned PDF.',
        'Choose the language of the text.',
        'Download the searchable PDF, or the plain text.',
    ],
    faqs: [
        {
            question: 'Which languages can it read?',
            answer: 'English, Hindi, Spanish, French, German, Italian, Portuguese, Russian, Arabic, Bengali, Tamil, simplified Chinese, Japanese and Korean. You can choose more than one for a document.',
        },
        {
            question: 'Will my scan look different?',
            answer: 'No. The text is added invisibly on top of the scan, so the page looks the same.',
        },
        {
            question: 'How accurate is it?',
            answer: 'Clean, straight print reads well. Handwriting and blurry photos do not. The result shows how certain the reading was.',
        },
    ],
    next: ['pdf-to-word', 'translate', 'compress'],
};
