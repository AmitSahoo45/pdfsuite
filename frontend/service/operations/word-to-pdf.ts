import type { Operation } from '@/types/operation';

import { convertAll, type OfficeOptions } from './office-to-pdf';

export type { OfficeOptions };

export const DEFAULT_WORD_TO_PDF_OPTIONS: OfficeOptions = { archive: false };

export const run: Operation<OfficeOptions> = (files, options, context) => convertAll(files, context, options);
