import { runQpdf } from '@/lib/qpdf';
import type { Operation } from '@/types/operation';

import { eachFile, pdfOutput, readBytes } from './shared';
import { type ProtectOptions } from './options';

export { DEFAULT_PROTECT_OPTIONS, type ProtectOptions } from './options';

const randomPassword = (): string =>
    Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => (byte % 36).toString(36)).join('');

export const run: Operation<ProtectOptions> = (files, options, context) => {
    const restricted = !options.allowPrint || !options.allowCopy || !options.allowEdit;
    if (!options.password && !restricted) throw new Error('Type a password, or turn off at least one permission.');

    return eachFile(files, context, 'Locking', async (file) => {
        // Giving the open password owner rights would let everyone who opens the file lift the limits.
        const owner = options.ownerPassword || (restricted ? randomPassword() : options.password);
        const { output, messages } = await runQpdf(await readBytes(file), [
            // With their names, because qpdf reads a bare "-abc" as an option and "@abc" as a file of options.
            'input.pdf', '--encrypt', `--user-password=${options.password}`, `--owner-password=${owner}`, '--bits=256',
            `--print=${options.allowPrint ? 'full' : 'none'}`,
            `--extract=${options.allowCopy ? 'y' : 'n'}`,
            `--modify=${options.allowEdit ? 'all' : 'none'}`,
            '--', 'output.pdf',
        ]);
        if (!output) throw new Error(messages[0]?.includes('password') ? 'This PDF is already locked. Unlock it first.' : 'This PDF could not be locked. Try Repair PDF first.');
        return pdfOutput(file.name, 'protected', output);
    });
};
