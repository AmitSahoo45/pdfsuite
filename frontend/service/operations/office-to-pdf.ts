import { convertOffice, stopOffice } from '@/lib/office';
import { csvToXlsx, fitWorkbook, scriptsInFile, type SheetFit } from '@/lib/officeFiles';
import type { OperationContext, OperationFile, OperationResult } from '@/types/operation';

import { eachFile, pdfOutput, readBytes } from './shared';

export interface OfficeOptions {
    /** Save in the archive format PDF/A-2b. */
    archive: boolean;
}

export interface ExcelOptions extends OfficeOptions, SheetFit { }

export interface PowerpointOptions extends OfficeOptions {
    notes: boolean;
}

const filterOf = (archive: boolean, notes = false): string => JSON.stringify({
    ExportBookmarks: { type: 'boolean', value: 'true' },
    ...(archive ? { SelectPdfVersion: { type: 'long', value: '2' } } : {}),
    ...(notes ? { ExportNotesPages: { type: 'boolean', value: 'true' } } : {}),
});

export const convertAll = async (files: OperationFile[], context: OperationContext, options: OfficeOptions & Partial<ExcelOptions & PowerpointOptions>): Promise<OperationResult> => {
    try {
        return await eachFile(files, context, 'Converting', async (file, index, report) => {
            let name = file.name;
            let data = await readBytes(file);
            if (data.length === 0) throw new Error(`${file.name} is empty.`);
            const scripts = await scriptsInFile(data, name).catch(() => []);
            const send = (format: 'pdf' | 'xlsx', filter?: string) => convertOffice({
                data, name, format, filter, scripts, signal: context.signal,
                onProgress: (label, fraction) => (fraction === null ? context.onProgress({ label, fraction: files.length > 1 ? index / files.length : null }) : report(fraction, label)),
            });
            if (options.fit) {
                const kind = name.split('.').pop()?.toLowerCase();
                const settings = { fit: options.fit, orientation: options.orientation ?? 'keep' } as SheetFit;
                if (kind === 'csv' || kind === 'tsv') {
                    data = await csvToXlsx(data, name);
                    name = `${name}.xlsx`;
                } else if (kind !== 'xlsx' && kind !== 'xlsm' && (settings.fit !== 'none' || settings.orientation !== 'keep')) {
                    // Print settings can only be changed in the newer format.
                    data = await send('xlsx');
                    name = `${name}.xlsx`;
                }
                data = await fitWorkbook(data, settings);
            }
            return pdfOutput(file.name, '', await send('pdf', filterOf(options.archive, options.notes)));
        });
    } finally {
        // It holds a few hundred megabytes while it runs.
        stopOffice();
    }
};
