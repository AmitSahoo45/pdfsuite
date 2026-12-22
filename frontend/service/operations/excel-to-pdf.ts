import type { Operation } from '@/types/operation';

import { convertAll, type ExcelOptions } from './office-to-pdf';

export type { ExcelOptions };

export const DEFAULT_EXCEL_TO_PDF_OPTIONS: ExcelOptions = { archive: false, fit: 'width', orientation: 'keep' };

export const run: Operation<ExcelOptions> = (files, options, context) => convertAll(files, context, options);
