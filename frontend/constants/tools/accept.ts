export const ACCEPT_PDF: Record<string, string[]> = { 'application/pdf': ['.pdf'] };

export const ACCEPT_WORD: Record<string, string[]> = {
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
    'application/msword': ['.doc'],
    'application/vnd.oasis.opendocument.text': ['.odt'],
    'application/rtf': ['.rtf'],
    'text/rtf': ['.rtf'],
    'text/plain': ['.txt'],
};

export const ACCEPT_POWERPOINT: Record<string, string[]> = {
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
    'application/vnd.ms-powerpoint': ['.ppt'],
    'application/vnd.oasis.opendocument.presentation': ['.odp'],
};

export const ACCEPT_EXCEL: Record<string, string[]> = {
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
    'application/vnd.ms-excel': ['.xls'],
    'application/vnd.oasis.opendocument.spreadsheet': ['.ods'],
    'application/vnd.ms-excel.sheet.macroenabled.12': ['.xlsm'],
    'text/csv': ['.csv'],
    'text/tab-separated-values': ['.tsv'],
};

export const ACCEPT_HTML: Record<string, string[]> = { 'text/html': ['.html', '.htm'] };
