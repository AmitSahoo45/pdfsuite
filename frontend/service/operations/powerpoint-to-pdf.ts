import type { Operation } from '@/types/operation';

import { convertAll, type PowerpointOptions } from './office-to-pdf';

export type { PowerpointOptions };

export const DEFAULT_POWERPOINT_TO_PDF_OPTIONS: PowerpointOptions = { archive: false, notes: false };

export const run: Operation<PowerpointOptions> = (files, options, context) => convertAll(files, context, options);
