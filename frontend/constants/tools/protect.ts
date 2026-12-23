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
    faqs: [
        {
            question: 'What happens if I forget the password?',
            answer: 'Nobody can open the file, and we cannot help: the password never leaves your device. Keep the original.',
        },
        {
            question: 'How safe are the permissions?',
            answer: 'They are a request that PDF programs are expected to follow, and some do not. Only the password to open the file really keeps people out.',
        },
        {
            question: 'How strong is the encryption?',
            answer: 'AES with 256-bit keys, the strongest that PDF offers. It is only as good as your password, so make it long.',
        },
    ],
    next: ['redact', 'watermark', 'compress'],
};
