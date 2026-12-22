import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_PDF } from './accept';

export const pdfToExcelTool: ToolDefinition = {
    id: 'pdf-to-excel',
    slug: 'pdf-to-excel',
    name: 'PDF to Excel',
    short: 'Pull tables out into a spreadsheet.',
    lead: 'Find the tables in a PDF and put them in a spreadsheet, with numbers and dates you can calculate with.',
    seoTitle: 'Convert PDF tables to Excel (XLSX)',
    seoDescription: 'Extract tables from PDF into Excel with real numbers and dates. Runs in your browser, so bank statements stay with you.',
    keywords: ['xlsx', 'xls', 'csv', 'spreadsheet', 'table', 'bank statement', 'data'],
    accept: ACCEPT_PDF,
    inputNoun: 'PDFs',
    maxFiles: 10,
    maxFileSizeMB: 200,
    runsOn: 'device',
    steps: [
        'Add a PDF with tables.',
        'Check which tables were found.',
        'Download the XLSX or CSV file.',
    ],
    faqs: [],
    next: ['excel-to-pdf', 'pdf-to-markdown'],
};
