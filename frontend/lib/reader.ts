/**
 * The code that reads and draws PDFs, loaded when it is needed. Always through here: another `import()` of the same
 * module becomes a chunk with another name, and what was fetched ahead would be fetched again.
 */
export const loadReader = () => import('./pdfjs');
export const loadCanvas = () => import('./canvas');
/** Lines of text that can be changed, for Edit. */
export const loadTextLines = () => import('./pdfLayout');
/** Where each letter stands on a page, for Redact. */
export const loadLetters = () => import('./placedText');
/** What the fields of a form are, for PDF forms. */
export const loadFormReader = () => Promise.all([import('./pdfEncryption'), import('./formFields')]);
/** Pixels and corners of photos, for Scan to PDF. */
export const loadScanner = () => import('@/service/operations/scan-to-pdf');
