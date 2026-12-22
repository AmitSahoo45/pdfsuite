import { runQpdf } from '@/lib/qpdf';
import { UnlockPdfError, unlockPdfBytes } from '@/service/pdfUnlockService';
import type { Operation } from '@/types/operation';

import { eachFile, pdfOutput, readBytes } from './shared';

export interface UnlockOptions {
    /** By file index. Files with restrictions only need none. */
    passwords: Record<number, string>;
}

/** qpdf keeps everything else in the file as it was; the pdf-lib route is the fallback. */
export const decryptPdf = async (bytes: Uint8Array, password = ''): Promise<Uint8Array> => {
    const { output, messages } = await runQpdf(bytes, [`--password=${password}`, '--decrypt', 'input.pdf', 'output.pdf']);
    if (output) return output;
    if (messages.some((line) => line.includes('invalid password')))
        throw password
            ? new UnlockPdfError('password-incorrect', 'That password does not open this PDF.')
            : new UnlockPdfError('password-required', 'This PDF needs its password. Type it and try again.');
    return unlockPdfBytes(bytes, { password });
};

export const run: Operation<UnlockOptions> = (files, { passwords }, context) =>
    eachFile(files, context, 'Unlocking', async (file, index) =>
        pdfOutput(file.name, 'unlocked', await decryptPdf(await readBytes(file), passwords[index] ?? '')));
