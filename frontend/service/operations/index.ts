import { loadPdfjs } from '@/lib/pdfjs';
import { warmQpdf } from '@/lib/qpdf';
import type { JobId, Operation } from '@/types/operation';

type Loader = () => Promise<{ run: Operation<never> }>;

/** Each operation is its own chunk, so a tool loads only the engines it needs. */
const LOADERS: Record<JobId, Loader> = {
    merge: () => import('./merge'),
    split: () => import('./split'),
    organize: () => import('./organize'),
    rotate: () => import('./rotate'),
    crop: () => import('./crop'),
    'page-numbers': () => import('./page-numbers'),
    compress: () => import('./compress'),
    repair: () => import('./repair'),
    ocr: () => import('./ocr'),
    protect: () => import('./protect'),
    unlock: () => import('./unlock'),
    redact: () => import('./redact'),
    'pdf-to-jpg': () => import('./pdf-to-jpg'),
    'pdf-to-word': () => import('./pdf-to-word'),
    'pdf-to-powerpoint': () => import('./pdf-to-powerpoint'),
    'pdf-to-excel': () => import('./pdf-to-excel'),
    'pdf-to-markdown': () => import('./pdf-to-markdown'),
    'pdf-to-pdfa': () => import('./pdf-to-pdfa'),
    'jpg-to-pdf': () => import('./jpg-to-pdf'),
    'word-to-pdf': () => import('./word-to-pdf'),
    'powerpoint-to-pdf': () => import('./powerpoint-to-pdf'),
    'excel-to-pdf': () => import('./excel-to-pdf'),
    'scan-to-pdf': () => import('./scan-to-pdf'),
    edit: () => import('./edit'),
    sign: () => import('./sign'),
    forms: () => import('./forms'),
    watermark: () => import('./watermark'),
    compare: () => import('./compare'),
    'document-text': () => import('./document-text'),
    'write-translation': () => import('./write-translation'),
};

const loadFonts = () => import('@/service/pdfEditService').then(({ loadEditFonts }) => loadEditFonts());

/** Engines and fonts that a job loads only while it runs. */
const ENGINES_OF: Partial<Record<JobId, (() => Promise<unknown>)[]>> = {
    compress: [warmQpdf], protect: [warmQpdf], unlock: [warmQpdf], redact: [loadPdfjs, warmQpdf], repair: [loadPdfjs, warmQpdf],
    ocr: [loadPdfjs], 'pdf-to-jpg': [loadPdfjs], 'pdf-to-word': [loadPdfjs], 'pdf-to-excel': [loadPdfjs], 'pdf-to-powerpoint': [loadPdfjs],
    'pdf-to-markdown': [loadPdfjs], 'pdf-to-pdfa': [loadPdfjs], compare: [loadPdfjs], 'document-text': [loadPdfjs], 'write-translation': [loadPdfjs, loadFonts],
    edit: [loadFonts], sign: [loadFonts], watermark: [loadFonts], 'page-numbers': [loadFonts],
};

/** Loads everything a job needs before there is a file. */
export const warmOperation = async (id: JobId): Promise<void> => {
    await Promise.all([LOADERS[id](), ...(ENGINES_OF[id] ?? []).map((load) => load())]);
};

export const loadOperation = async (id: JobId): Promise<Operation<unknown>> => (await LOADERS[id]()).run as Operation<unknown>;
