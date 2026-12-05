// @pdf-lib/fontkit 1.1.1 was compiled with regenerator. Its Indic shaper, which runs for
// Devanagari text, reads a global `regeneratorRuntime` that nothing else in the app defines.
// Always get fontkit from this module so the runtime is installed first.
import 'regenerator-runtime/runtime';

import * as fontkitModule from '@pdf-lib/fontkit';
import type { PDFDocument } from 'pdf-lib';

type FontkitInstance = Parameters<PDFDocument['registerFontkit']>[0];

const resolveFontkit = (): FontkitInstance => {
    const mod = fontkitModule as unknown as { default?: FontkitInstance };
    if (mod.default && typeof mod.default.create === 'function')
        return mod.default;
    return fontkitModule as unknown as FontkitInstance;
};

export const fontkit: FontkitInstance = resolveFontkit();
