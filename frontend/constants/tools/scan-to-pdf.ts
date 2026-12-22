import { ACCEPTED_IMAGE_TYPES } from '@/types/imageToPdf';
import type { ToolDefinition } from '@/types/tool';

export const scanToPdfTool: ToolDefinition = {
    id: 'scan-to-pdf',
    slug: 'scan-to-pdf',
    name: 'Scan to PDF',
    short: 'Use your camera as a document scanner.',
    lead: 'Photograph pages with your camera. Edges are found, straightened and cleaned up, and saved as a PDF.',
    seoTitle: 'Scan documents to PDF with your camera',
    seoDescription: 'Scan paper with your phone or webcam. Edges are found, pages straightened and cleaned up on your device, and saved as one PDF.',
    keywords: ['camera', 'photo', 'phone', 'scanner', 'document', 'receipt'],
    accept: ACCEPTED_IMAGE_TYPES,
    inputNoun: 'photos',
    maxFiles: 100,
    maxFileSizeMB: 50,
    runsOn: 'device',
    steps: [
        'Use the camera, or choose photos you already have.',
        'Check the corners of each page.',
        'Save them all as one PDF.',
    ],
    faqs: [
        {
            question: 'Do I need an app?',
            answer: 'No. Open this page on your phone and it uses the camera there. You can also choose photos you already have.',
        },
        {
            question: 'Can I search the text in my scan?',
            answer: 'Run OCR PDF on the result. It adds the text to the pages.',
        },
    ],
    next: ['ocr', 'compress', 'merge'],
};
