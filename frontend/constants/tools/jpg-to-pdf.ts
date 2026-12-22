import { ACCEPTED_IMAGE_TYPES } from '@/types/imageToPdf';
import type { ToolDefinition } from '@/types/tool';

export const jpgToPdfTool: ToolDefinition = {
    id: 'jpg-to-pdf',
    slug: 'image-to-pdf',
    name: 'JPG to PDF',
    short: 'Turn photos and images into a PDF.',
    lead: 'Turn JPG, PNG, HEIC, TIFF and other images into a PDF. Choose the page size, direction and margins.',
    seoTitle: 'Convert JPG and other images to PDF',
    seoDescription: 'Convert JPG, PNG, HEIC, TIFF, WebP, GIF, BMP and AVIF images to PDF in your browser. Set page size, orientation and margins.',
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
    faqs: [],
    next: ['merge', 'compress', 'ocr'],
};
