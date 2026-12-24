import { KEPT_BY_ANTHROPIC } from '@/constants/cloud';
import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const summarizeTool: ToolDefinition = {
    id: 'summarize',
    slug: 'summarize-pdf',
    name: 'Summarize PDF',
    short: 'Get the key points of a long document.',
    lead: 'Get the main points of a long document, with the pages they came from.',
    seoTitle: 'Summarize a PDF with AI',
    seoDescription: 'Summarize long PDFs into key points with page references. Uses the AI in your browser when it has one, and asks before using the cloud.',
    keywords: ['summary', 'ai', 'key points', 'tldr', 'abstract', 'shorten'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 1,
    maxFileSizeMB: 100,
    runsOn: 'device-or-cloud',
    steps: [
        'Add a PDF.',
        'Choose the length of the summary.',
        'Copy it, or follow the page links.',
    ],
    faqs: [
        {
            question: 'Does my document leave my device?',
            answer: `Not when the AI in your browser does the work. If you use Claude in the cloud, the text goes through our server to Anthropic, the company that makes Claude, after you press “Send the text”. The file and its pictures stay here. We keep none of it. ${KEPT_BY_ANTHROPIC}`,
        },
        {
            question: 'How can my browser do this by itself?',
            answer: 'Chrome and Edge on computers bring their own AI along. They download it once. After that it works without the internet, an account or a key. Opera, Firefox and Safari do not offer one to websites yet.',
        },
        {
            question: 'Can I trust the summary?',
            answer: 'Use it to find your way, not as a replacement. Every point names its pages, so you can check it there.',
        },
    ],
    next: ['translate', 'pdf-to-markdown'],
};
