import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pdfToMarkdownTool: ToolDefinition = {
    id: 'pdf-to-markdown',
    slug: 'pdf-to-markdown',
    name: 'PDF to Markdown',
    short: 'Clean text with headings, lists and tables.',
    lead: 'Turn a PDF into clean Markdown for notes, documentation or an AI prompt.',
    seoTitle: 'Convert PDF to Markdown',
    seoDescription: 'Convert PDF to clean Markdown with headings, lists, tables and links. Ideal for notes, docs and AI prompts. Nothing is uploaded.',
    keywords: ['md', 'text', 'llm', 'ai prompt', 'notes', 'obsidian', 'plain text', 'txt'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF.',
        'Check the preview.',
        'Copy the text or download the file.',
    ],
    faqs: [],
    next: ['summarize', 'pdf-to-word', 'translate'],
};
