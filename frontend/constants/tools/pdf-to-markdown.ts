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
        'Choose the pages and what to keep.',
        'Download the Markdown file.',
    ],
    faqs: [
        {
            question: 'What is kept?',
            answer: 'Headings, paragraphs, lists, tables, links, and bold and italic text. Pictures can come along in a ZIP.',
        },
        {
            question: 'Why use Markdown for AI prompts?',
            answer: 'It keeps the structure of a document in plain text, so a language model can tell headings and tables apart.',
        },
    ],
    next: ['summarize', 'pdf-to-word', 'translate'],
};
