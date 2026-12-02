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

export interface ImageFileMeta extends FileMeta {
    width: number;
    height: number;
    mimeType: string;
}

export const IMAGE_TO_PDF_MAX_FILES = 30;
export const IMAGE_TO_PDF_MAX_FILE_SIZE_MB = 15;
export const IMAGE_TO_PDF_MAX_EDGE = 4096;
export const PDF_MAX_PAGE_DIMENSION_PT = 14400;
export const PX_TO_PT = 72 / 96;

export const PAGE_SIZE_PT: Record<Exclude<ImagePageSize, 'fit'>, { width: number; height: number }> = {
    a4: { width: 595.28, height: 841.89 },
    letter: { width: 612, height: 792 },
    legal: { width: 612, height: 1008 },
};

export const MARGIN_PT: Record<ImagePageMargin, number> = {
    none: 0,
    small: 20,
    big: 48,
};

export const ACCEPTED_IMAGE_TYPES: Record<string, string[]> = {
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'image/webp': ['.webp'],
    'image/gif': ['.gif'],
    'image/bmp': ['.bmp'],
    'image/avif': ['.avif'],
};
