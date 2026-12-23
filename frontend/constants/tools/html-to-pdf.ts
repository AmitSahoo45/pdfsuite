import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_HTML } from './accept';

export const htmlToPdfTool: ToolDefinition = {
    id: 'html-to-pdf',
    slug: 'html-to-pdf',
    name: 'HTML to PDF',
    short: 'Save a web page or HTML file as PDF.',
    lead: 'Paste a web address or add an HTML file, and get a PDF of the page.',
    seoTitle: 'Convert a web page or HTML to PDF',
    seoDescription: 'Save any public web page as a PDF by its address, or convert an HTML file on your own device.',
    keywords: ['website', 'web page', 'url', 'link', 'webpage', 'save page'],
    accept: ACCEPT_HTML,
    inputNoun: 'HTML files',
    maxFiles: 1,
    maxFileSizeMB: 20,
    runsOn: 'server-url',
    steps: [
        'Paste the address of a public page, or add an HTML file.',
        'Choose the page size and direction.',
        'Download the PDF.',
    ],
    faqs: [
        {
            question: 'Can I save a page that needs a login?',
            answer: 'Not by its address, because our server opens the page without your account. Save the page as an HTML file in your browser and add that file instead.',
        },
        {
            question: 'Is the web address stored?',
            answer: 'No. Our server opens the page, sends back the PDF and keeps neither.',
        },
    ],
    next: ['compress', 'edit', 'merge'],
};
