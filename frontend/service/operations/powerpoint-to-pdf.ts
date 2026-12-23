import type { Operation } from '@/types/operation';

import { convertAll, type PowerpointOptions } from './office-to-pdf';

export { DEFAULT_POWERPOINT_TO_PDF_OPTIONS } from './options';

export const run: Operation<PowerpointOptions> = (files, options, context) => convertAll(files, context, options);
