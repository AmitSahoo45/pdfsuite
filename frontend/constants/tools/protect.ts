import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const protectTool: ToolDefinition = {
    id: 'protect',
    slug: 'protect-pdf',
    name: 'Protect PDF',
    short: 'Lock a PDF with a password.',
    lead: 'Lock a PDF with a password and choose what others may do with it. It uses AES-256 encryption.',
    seoTitle: 'Password-protect a PDF',
    seoDescription: 'Encrypt a PDF with a password using AES-256, right in your browser. The file and the password never leave your device.',
    keywords: ['add password', 'set password', 'password', 'encrypt', 'lock', 'secure', 'restrict', 'permissions'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 20,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add one or more PDFs.',
        'Type a password, and set permissions if you need them.',
        'Download the locked files.',
    ],
    faqs: [],
    next: ['redact', 'watermark', 'compress'],
};
