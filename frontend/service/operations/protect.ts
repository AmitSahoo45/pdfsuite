import { runQpdf } from '@/lib/qpdf';
import type { Operation } from '@/types/operation';

import { eachFile, pdfOutput, readBytes } from './shared';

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

const randomPassword = (): string =>
    Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) => (byte % 36).toString(36)).join('');

export const run: Operation<ProtectOptions> = (files, options, context) => {
    const restricted = !options.allowPrint || !options.allowCopy || !options.allowEdit;
    if (!options.password && !restricted) throw new Error('Type a password, or turn off at least one permission.');

    return eachFile(files, context, 'Locking', async (file) => {
        // Giving the open password owner rights would let everyone who opens the file lift the limits.
        const owner = options.ownerPassword || (restricted ? randomPassword() : options.password);
        const { output, messages } = await runQpdf(await readBytes(file), [
            'input.pdf', '--encrypt', options.password, owner, '256',
            `--print=${options.allowPrint ? 'full' : 'none'}`,
            `--extract=${options.allowCopy ? 'y' : 'n'}`,
            `--modify=${options.allowEdit ? 'all' : 'none'}`,
            '--', 'output.pdf',
        ]);
        if (!output) throw new Error(messages[0]?.includes('password') ? 'This PDF is already locked. Unlock it first.' : 'This PDF could not be locked. Try Repair PDF first.');
        return pdfOutput(file.name, 'protected', output);
    });
};
