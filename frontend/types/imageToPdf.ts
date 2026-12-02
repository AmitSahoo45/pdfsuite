import type { FileMeta } from '@/hook/fileMeta';

export type ImagePageSize = 'a4' | 'letter' | 'legal' | 'fit';
export type ImagePageOrientation = 'auto' | 'portrait' | 'landscape';
export type ImagePageMargin = 'none' | 'small' | 'big';
export type ImageFitMode = 'contain' | 'cover';

export interface ImageToPdfOptions {
    pageSize: ImagePageSize;
    orientation: ImagePageOrientation;
    margin: ImagePageMargin;
    fitMode: ImageFitMode;
    mergeIntoSinglePdf: boolean;
}

/** Page options that change how a single page looks (used by the card preview). */
export type ImagePageLayoutOptions = Omit<ImageToPdfOptions, 'mergeIntoSinglePdf'>;

/**
 * Defaults match iLovePDF "JPG to PDF": Fit (same page size as image), Portrait,
 * No margin, merge ON. `auto` orientation, Legal and `cover` are extra, non-default choices.
 */
export const DEFAULT_IMAGE_TO_PDF_OPTIONS: Readonly<ImageToPdfOptions> = {
    pageSize: 'fit',
    orientation: 'portrait',
    margin: 'none',
    fitMode: 'contain',
    mergeIntoSinglePdf: true,
};

export interface ImageFileMeta extends FileMeta {
    /** Upright (orientation-applied) pixel width of the first page; the same size the PDF layout uses. */
    width: number;
    /** Upright (orientation-applied) pixel height of the first page. */
    height: number;
    mimeType: string;
}

/** One PDF page worth of image data, ready for pdf-lib's embedJpg / embedPng. */
export interface PreparedPdfPage {
    format: 'jpeg' | 'png';
    bytes: Uint8Array;
    /** EXIF/TIFF orientation (1-8) still to apply when drawing; 1 means the pixels are upright. */
    orientation?: number;
    /** Upright source size in px for the page layout. Defaults to the embedded size after orientation. */
    layoutWidth?: number;
    layoutHeight?: number;
}

export const IMAGE_TO_PDF_MAX_FILES = 30;
export const IMAGE_TO_PDF_MAX_FILE_SIZE_MB = 15;
/** Largest canvas area iOS Safari allows; rasterized images are scaled to fit this budget. */
export const IMAGE_TO_PDF_MAX_PIXELS = 16_777_216;
/** Longest edge of the small card thumbnails. */
export const IMAGE_TO_PDF_THUMBNAIL_EDGE = 320;
/** JPEG quality used when an opaque image has to be re-encoded. */
export const IMAGE_TO_PDF_JPEG_QUALITY = 0.92;
export const PDF_MAX_PAGE_DIMENSION_PT = 14400;
/** PDF viewers (Acrobat) reject pages smaller than 3 x 3 units. */
export const PDF_MIN_PAGE_DIMENSION_PT = 3;
export const PX_TO_PT = 72 / 96;

export const PAGE_SIZE_PT: Record<Exclude<ImagePageSize, 'fit'>, { width: number; height: number }> = {
    a4: { width: 595.28, height: 841.89 },
    letter: { width: 612, height: 792 },
    legal: { width: 612, height: 1008 },
};

export const MARGIN_PT: Record<ImagePageMargin, number> = {
    none: 0,
    small: 20,
    big: 40,
};

export const ACCEPTED_IMAGE_TYPES: Record<string, string[]> = {
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/tiff': ['.tif', '.tiff'],
    'image/webp': ['.webp'],
    'image/gif': ['.gif'],
    'image/bmp': ['.bmp'],
    'image/avif': ['.avif'],
};

export const ACCEPTED_IMAGE_FORMATS_LABEL = 'JPG, PNG, TIFF, WebP, GIF, BMP, AVIF';
