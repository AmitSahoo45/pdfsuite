import { KEPT_BY_ANTHROPIC } from '@/constants/cloud';
import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const translateTool: ToolDefinition = {
    id: 'translate',
    slug: 'translate-pdf',
    name: 'Translate PDF',
    short: 'Read a document in another language.',
    lead: 'Translate a document and keep its layout, or get each page followed by its translation.',
    seoTitle: 'Translate a PDF and keep its layout',
    seoDescription: 'Translate PDFs into Hindi, Spanish, French and more while keeping the layout. Uses your browser’s AI when available.',
    keywords: ['language', 'hindi', 'english', 'spanish', 'translation', 'ai'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 100,
    runsOn: 'device-or-cloud',
    steps: [
        'Add a PDF.',
        'Choose the language you want.',
        'Download the translated PDF.',
    ],
    faqs: [
        {
            question: 'Does my document leave my device?',
            answer: `Not when the translator in your browser does the work. If you use Claude in the cloud, the text goes through our server to Anthropic, the company that makes Claude, after you press “Send the text”. The file and its pictures stay here. We keep none of it. ${KEPT_BY_ANTHROPIC}`,
        },
        {
            question: 'How can my browser do this by itself?',
            answer: 'Chrome and Edge on computers bring their own AI along. They download it once. After that it works without the internet, an account or a key. Opera, Firefox and Safari do not offer one to websites yet.',
        },
        {
            question: 'Can I use it for official documents?',
            answer: 'An AI translates the text and makes mistakes. For contracts or public offices, have a person check it or order a certified translation.',
        },
    ],
    next: ['summarize', 'pdf-to-word'],
};
