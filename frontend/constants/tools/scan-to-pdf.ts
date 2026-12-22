import { ACCEPTED_IMAGE_TYPES } from '@/types/imageToPdf';
import type { ToolDefinition } from '@/types/tool';

export const scanToPdfTool: ToolDefinition = {
    id: 'scan-to-pdf',
    slug: 'scan-to-pdf',
    name: 'Scan to PDF',
    short: 'Use your camera as a document scanner.',
    lead: 'Photograph pages with your camera. Edges are found, straightened and cleaned up, and saved as a PDF.',
    seoTitle: 'Scan documents to PDF with your camera',
    seoDescription: 'Scan paper with your phone or webcam. Automatic edges, straightening and clean-up on your device, saved as a searchable PDF.',
    keywords: ['camera', 'photo', 'phone', 'scanner', 'document', 'receipt'],
    accept: ACCEPTED_IMAGE_TYPES,
    inputNoun: 'photos',
    maxFiles: 100,
    maxFileSizeMB: 50,
    runsOn: 'device',
    steps: [
        'Allow the camera, or send the scan from your phone.',
        'Take a photo of each page and adjust the corners.',
        'Save them all as one PDF.',
    ],
    faqs: [],
    next: ['ocr', 'compress', 'merge'],
};
