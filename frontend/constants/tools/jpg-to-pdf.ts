import { ACCEPTED_IMAGE_TYPES } from '@/types/imageToPdf';
import type { ToolDefinition } from '@/types/tool';

export const jpgToPdfTool: ToolDefinition = {
    id: 'jpg-to-pdf',
    slug: 'image-to-pdf',
    name: 'JPG to PDF',
    short: 'Turn photos and images into a PDF.',
    lead: 'Turn JPG, PNG, WebP, TIFF and other images into a PDF. Choose the page size, direction and margins.',
    seoTitle: 'Convert JPG and other images to PDF',
    seoDescription: 'Convert JPG, PNG, WebP, TIFF, GIF, BMP and AVIF images to PDF in your browser. Set page size, orientation and margins.',
    keywords: ['image', 'photo', 'png', 'heic', 'picture', 'tiff', 'webp', 'screenshot'],
    accept: ACCEPTED_IMAGE_TYPES,
    inputNoun: 'images',
    maxFiles: 100,
    maxFileSizeMB: 50,
    runsOn: 'device',
    steps: [
        'Add your images.',
        'Put them in order and choose the page layout.',
        'Download one PDF, or one for each image.',
    ],
    faqs: [
        {
            question: 'Which image formats work?',
            answer: 'JPG, PNG, WebP, GIF, BMP, AVIF and TIFF, including TIFF files with several pages.',
        },
        {
            question: 'Can I use HEIC photos from an iPhone?',
            answer: 'Yes in Safari, which can open them. Chrome, Edge and Firefox usually cannot, so save the photos as JPG first.',
        },
        {
            question: 'Are my photos made smaller?',
            answer: 'No. JPG and PNG files go into the PDF exactly as they are. If the result is too large to send, run Compress PDF on it.',
        },
    ],
    next: ['merge', 'compress', 'ocr'],
};
