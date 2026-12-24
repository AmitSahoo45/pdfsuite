import type { Corners, ScanFilter } from '@/lib/scan';
import type { FieldValue } from '@/lib/formFields';
import type { PatternId } from '@/lib/findText';
import type { SheetFit } from '@/lib/officeFiles';
import type { EditImageBytes, OverlayObject } from '@/types/editOverlay';
import { DEFAULT_IMAGE_TO_PDF_OPTIONS, type ImageToPdfOptions } from '@/types/imageToPdf';

/**
 * What every operation can be told, with its defaults. Kept apart from the operations so that pages and
 * workflows can use them without loading a PDF engine.
 */

export interface MergeOptions {
    /** One bookmark per source file, so a long result stays easy to navigate. */
    bookmarks: boolean;
    filename?: string;
}

export const DEFAULT_MERGE_OPTIONS: MergeOptions = { bookmarks: true };

export interface SplitOptions {
    mode: 'range' | 'extract-all' | 'extract-selected' | 'fixed' | 'size';
    /** "1-3, 7" for `range` and `extract-selected`. */
    ranges: string;
    every: number;
    /** Largest size of each part, for `size`. */
    maxMegabytes: number;
    oneFile: boolean;
}

export const DEFAULT_SPLIT_OPTIONS: SplitOptions = { mode: 'range', ranges: '', every: 1, maxMegabytes: 5, oneFile: false };

export interface OrganizePage {
    /** Index of the source file, or null for an empty page. */
    file: number | null;
    page: number;
    /** Degrees added to the page's own rotation. */
    rotation: number;
}

export interface OrganizeOptions {
    pages: OrganizePage[];
}

export interface RotateOptions {
    angle: 90 | 180 | 270;
    which: 'all' | 'portrait' | 'landscape' | 'range';
    ranges: string;
    /** Turns made page by page: file index, page index, degrees. Such a page keeps its own turn, whatever `angle` and the shape of the page say. */
    pages?: Record<number, Record<number, number>>;
}

export const DEFAULT_ROTATE_OPTIONS: RotateOptions = { angle: 90, which: 'all', ranges: '' };

/** The part of the page to keep, as fractions of the page as it is shown, from its top left corner. */
export interface CropArea {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface CropOptions {
    area: CropArea;
    ranges: string;
    /** Different areas for single pages, by page index. */
    perPage?: Record<number, CropArea>;
}

export type NumberPosition = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';

export interface PageNumberOptions {
    position: NumberPosition;
    /** Swap left and right on even pages, for double-sided printing. */
    mirror: boolean;
    /** Text with {n} for the number and {total} for the last number. */
    format: string;
    style: 'decimal' | 'roman' | 'letters';
    start: number;
    /** Pages that get a number; empty means all. */
    ranges: string;
    fontSize: number;
    bold: boolean;
    color: string;
    /** Distance from the page edge in points. */
    margin: number;
}

export const DEFAULT_PAGE_NUMBER_OPTIONS: PageNumberOptions = {
    position: 'bottom-center', mirror: false, format: '{n}', style: 'decimal', start: 1, ranges: '',
    fontSize: 11, bold: false, color: '#000000', margin: 28,
};

export type CompressLevel = 'light' | 'balanced' | 'strong';

export interface CompressOptions {
    level: CompressLevel;
    /** When set, quality goes down step by step until the file fits. */
    targetKilobytes: number | null;
}

export const DEFAULT_COMPRESS_OPTIONS: CompressOptions = { level: 'balanced', targetKilobytes: null };

export type RepairOptions = Record<string, never>;

export const OCR_LANGUAGES = {
    eng: 'English', hin: 'Hindi', spa: 'Spanish', fra: 'French', deu: 'German', ita: 'Italian', por: 'Portuguese', rus: 'Russian',
    ara: 'Arabic', ben: 'Bengali', tam: 'Tamil', chi_sim: 'Chinese (simplified)', jpn: 'Japanese', kor: 'Korean',
} as const;

export type OcrLanguage = keyof typeof OCR_LANGUAGES;

export interface OcrOptions {
    languages: OcrLanguage[];
    ranges: string;
    output: 'pdf' | 'text';
    /** Read pages that already have text again. */
    redo: boolean;
}

export const DEFAULT_OCR_OPTIONS: OcrOptions = { languages: ['eng'], ranges: '', output: 'pdf', redo: false };

export interface ProtectOptions {
    /** Needed to open the file. Empty when only restrictions are wanted. */
    password: string;
    /** Needed to change the restrictions. A random one is used when empty. */
    ownerPassword: string;
    allowPrint: boolean;
    allowCopy: boolean;
    allowEdit: boolean;
}

export const DEFAULT_PROTECT_OPTIONS: ProtectOptions = { password: '', ownerPassword: '', allowPrint: true, allowCopy: true, allowEdit: true };

export interface UnlockOptions {
    /** By file index. Files with restrictions only need none. */
    passwords: Record<number, string>;
}

export interface RedactArea {
    page: number;
    /** Fractions of the displayed page, from the top left. */
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface RedactOptions {
    /** Areas drawn by hand, by file index. */
    areas: Record<number, RedactArea[]>;
    terms: string[];
    patterns: PatternId[];
    matchCase: boolean;
    wholeWords: boolean;
    color: string;
    /** Remove title, author, comments, attachments and other hidden data as well. */
    cleanHidden: boolean;
}

export const DEFAULT_REDACT_OPTIONS: RedactOptions = { areas: {}, terms: [], patterns: [], matchCase: false, wholeWords: false, color: '#000000', cleanHidden: true };

export interface PdfToImageOptions {
    /** Whole pages, or the pictures inside them. */
    mode: 'pages' | 'pictures';
    format: 'jpg' | 'png' | 'webp';
    dpi: number;
    quality: number;
    ranges: string;
    transparent: boolean;
}

export const DEFAULT_PDF_TO_IMAGE_OPTIONS: PdfToImageOptions = { mode: 'pages', format: 'jpg', dpi: 150, quality: 0.9, ranges: '', transparent: false };

export interface PdfToWordOptions {
    ranges: string;
    /** `pages` starts a new page where the PDF does; `flow` lets the text run on. */
    layout: 'pages' | 'flow';
    images: boolean;
}

export const DEFAULT_PDF_TO_WORD_OPTIONS: PdfToWordOptions = { ranges: '', layout: 'pages', images: true };

export interface PdfToPowerPointOptions {
    ranges: string;
    /** `editable`: real text over the artwork. `picture`: each page as one image, always exact. */
    mode: 'editable' | 'picture';
}

export const DEFAULT_PDF_TO_POWERPOINT_OPTIONS: PdfToPowerPointOptions = { ranges: '', mode: 'editable' };

export interface PdfToExcelOptions {
    ranges: string;
    /** `tables`: one sheet per table, joined across pages. `pages`: one sheet per page with all text. */
    layout: 'tables' | 'pages';
    /** Turn printed numbers and dates into values Excel can calculate with. */
    numbers: boolean;
}

export const DEFAULT_PDF_TO_EXCEL_OPTIONS: PdfToExcelOptions = { ranges: '', layout: 'tables', numbers: true };

export interface PdfToMarkdownOptions {
    ranges: string;
    /** Save pictures next to the text and link them. */
    images: boolean;
    /** Leave running headers, footers and page numbers out. */
    skipRunningText: boolean;
    pageMarks: boolean;
}

export const DEFAULT_PDF_TO_MARKDOWN_OPTIONS: PdfToMarkdownOptions = { ranges: '', images: true, skipRunningText: true, pageMarks: false };

export interface PdfToPdfaOptions {
    /** Resolution of pages that have to become pictures. */
    dpi: number;
}

export const DEFAULT_PDF_TO_PDFA_OPTIONS: PdfToPdfaOptions = { dpi: 250 };

export type JpgToPdfOptions = ImageToPdfOptions;

export const DEFAULT_JPG_TO_PDF_OPTIONS: JpgToPdfOptions = { ...DEFAULT_IMAGE_TO_PDF_OPTIONS };

export interface OfficeOptions {
    /** Save in the archive format PDF/A-2b. */
    archive: boolean;
}

export interface ExcelOptions extends OfficeOptions, SheetFit { }

export interface PowerpointOptions extends OfficeOptions {
    notes: boolean;
}

export const DEFAULT_WORD_TO_PDF_OPTIONS: OfficeOptions = { archive: false };

export const DEFAULT_EXCEL_TO_PDF_OPTIONS: ExcelOptions = { archive: false, fit: 'width', orientation: 'keep' };

export const DEFAULT_POWERPOINT_TO_PDF_OPTIONS: PowerpointOptions = { archive: false, notes: false };

export interface ScanOptions {
    /** Corners set by hand, by file index. Others are found automatically. */
    corners: Record<number, Corners>;
    filter: ScanFilter;
    pageSize: 'a4' | 'letter' | 'fit';
    filename: string;
}

export const DEFAULT_SCAN_OPTIONS: ScanOptions = { corners: {}, filter: 'color', pageSize: 'a4', filename: 'scan' };

export interface EditOptions {
    overlays: OverlayObject[];
    images: Record<string, EditImageBytes>;
    /** Lines of the original text to take out, in points of the displayed page. */
    removed?: { page: number; x: number; y: number; width: number; height: number }[];
}

export const DEFAULT_EDIT_OPTIONS: EditOptions = { overlays: [], images: {} };

export type SignOptions = EditOptions;

export const DEFAULT_SIGN_OPTIONS: SignOptions = DEFAULT_EDIT_OPTIONS;

export interface NewField {
    kind: 'text' | 'checkbox' | 'dropdown' | 'radio';
    name: string;
    page: number;
    /** Fractions of the displayed page, from the top left. */
    x: number;
    y: number;
    width: number;
    height: number;
    options?: string[];
    multiline?: boolean;
    required?: boolean;
    value?: FieldValue;
}

export interface FormsOptions {
    values: Record<string, FieldValue>;
    add: NewField[];
    /** Turn the form into normal page content that nobody can change. */
    flatten: boolean;
}

export const DEFAULT_FORMS_OPTIONS: FormsOptions = { values: {}, add: [], flatten: false };

export type NinePosition =
    | 'top-left' | 'top-center' | 'top-right'
    | 'middle-left' | 'middle-center' | 'middle-right'
    | 'bottom-left' | 'bottom-center' | 'bottom-right';

export interface WatermarkOptions {
    kind: 'text' | 'image';
    text: string;
    image?: EditImageBytes & { width: number; height: number };
    /** Text size in points, or image width as a share of the page width (0 to 1). */
    fontSize: number;
    imageScale: number;
    bold: boolean;
    color: string;
    opacity: number;
    rotation: number;
    placement: 'single' | 'tile';
    position: NinePosition;
    layer: 'over' | 'under';
    ranges: string;
}

export const DEFAULT_WATERMARK_OPTIONS: WatermarkOptions = {
    kind: 'text', text: 'DRAFT', fontSize: 72, imageScale: 0.4, bold: true, color: '#b8102f', opacity: 0.25,
    rotation: -45, placement: 'single', position: 'middle-center', layer: 'over', ranges: '',
};

export interface CompareOptions {
    ignoreCase: boolean;
    ignorePunctuation: boolean;
    /** Also look for differences in pictures and layout. */
    visual: boolean;
}

export const DEFAULT_COMPARE_OPTIONS: CompareOptions = { ignoreCase: false, ignorePunctuation: false, visual: true };
