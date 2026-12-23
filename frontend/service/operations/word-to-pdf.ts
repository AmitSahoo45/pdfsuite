import type { Operation } from '@/types/operation';

import { convertAll, type OfficeOptions } from './office-to-pdf';

export { DEFAULT_WORD_TO_PDF_OPTIONS } from './options';

export const run: Operation<OfficeOptions> = (files, options, context) => convertAll(files, context, options);
