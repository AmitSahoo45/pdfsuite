/**
 * The code that reads and draws PDFs, loaded when it is needed. Always through here: another `import()` of the same
 * module becomes a chunk with another name, and what was fetched ahead would be fetched again.
 */
export const loadReader = () => import('./pdfjs');
export const loadCanvas = () => import('./canvas');
/** Lines of text that can be changed, for Edit. */
export const loadTextLines = () => import('./pdfLayout');
/** Pixels and corners of photos, for Scan to PDF. */
export const loadScanner = () => import('@/service/operations/scan-to-pdf');
