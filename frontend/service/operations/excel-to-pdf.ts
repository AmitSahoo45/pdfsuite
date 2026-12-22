import type { Operation } from '@/types/operation';

import { convertAll, type ExcelOptions } from './office-to-pdf';

export { DEFAULT_EXCEL_TO_PDF_OPTIONS } from './options';

export const run: Operation<ExcelOptions> = (files, options, context) => convertAll(files, context, options);
