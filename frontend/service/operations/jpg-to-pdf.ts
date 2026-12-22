import type { ImageFileMeta, ImageToPdfOptions } from '@/types/imageToPdf';
import { DEFAULT_IMAGE_TO_PDF_OPTIONS } from '@/types/imageToPdf';
import { convertImageFilesToPdf } from '@/service/imageToPdfService';
import type { Operation } from '@/types/operation';

export type JpgToPdfOptions = ImageToPdfOptions;
export const DEFAULT_JPG_TO_PDF_OPTIONS: JpgToPdfOptions = { ...DEFAULT_IMAGE_TO_PDF_OPTIONS };

export const run: Operation<JpgToPdfOptions> = async (files, options, { signal, onProgress }) => {
    const { outputs, warnings } = await convertImageFilesToPdf({
        files: files.map((file) => ({
            name: file.name,
            rotation: file.rotation ?? 0,
            file: file.blob instanceof File ? file.blob : new File([file.blob], file.name, { type: file.blob.type }),
        }) as ImageFileMeta),
        options,
        signal,
        onProgress: ({ completed, total, currentFileName }) =>
            onProgress({ label: currentFileName ? `Adding ${currentFileName}` : 'Saving', fraction: completed / total }),
    });
    return { outputs, warnings: warnings.map((warning) => `${warning.fileName}: ${warning.message}`) };
};
