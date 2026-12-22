import type { ToolDefinition } from '@/types/tool';

import { ACCEPT_EXCEL } from './accept';

export const excelToPdfTool: ToolDefinition = {
    id: 'excel-to-pdf',
    slug: 'excel-to-pdf',
    name: 'Excel to PDF',
    short: 'Turn XLSX, XLS, ODS and CSV into PDF.',
    lead: 'Turn spreadsheets into PDFs, with wide sheets fitted to the page. The conversion runs on your device.',
    seoTitle: 'Convert Excel to PDF',
    seoDescription: 'Convert XLSX, XLS, ODS and CSV to PDF in your browser and fit wide sheets to the page. Your data is never uploaded.',
    keywords: ['xlsx', 'xls', 'ods', 'csv', 'spreadsheet', 'sheet'],
    accept: ACCEPT_EXCEL,
    inputNoun: 'spreadsheets',
    maxFiles: 20,
    maxFileSizeMB: 100,
    runsOn: 'device',
    steps: [
        'Add your spreadsheets.',
        'Choose how sheets fit on the page.',
        'Download the PDFs.',
    ],
    faqs: [
        {
            question: 'How do I stop columns from being cut off?',
            answer: 'Keep “All columns on one page”. For very wide sheets, choose landscape as well.',
        },
        {
            question: 'Which files work?',
            answer: 'XLSX, XLSM, XLS, ODS, CSV and TSV. Macros are not run.',
        },
        {
            question: 'Why is there a download the first time?',
            answer: 'The converter is LibreOffice, which runs in your browser. It is about 80 MB, and your browser keeps it for next time.',
        },
    ],
    next: ['merge', 'compress', 'protect'],
};
