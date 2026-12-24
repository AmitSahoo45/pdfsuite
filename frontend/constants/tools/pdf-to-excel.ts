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
        'Choose one sheet for each table or for each page.',
        'Download the XLSX file.',
    ],
    faqs: [
        {
            question: 'Can I calculate with the numbers?',
            answer: 'Yes. Printed numbers and dates are turned into real values. When the tables do not show whether 1.234 is more than a thousand or a little more than one, or a column does not show whether 03/04 is in March or April, the cell stays text. You can also turn this off to keep everything as text.',
        },
        {
            question: 'What happens with a table that runs over several pages?',
            answer: 'It is joined into one sheet, and the repeated heading is left out.',
        },
        {
            question: 'Can it read a scanned statement?',
            answer: 'Run OCR PDF on it first, then convert the result. Check the figures afterwards.',
        },
    ],
    next: ['excel-to-pdf', 'pdf-to-markdown'],
};
