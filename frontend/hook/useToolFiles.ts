'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useDropzone, type DropzoneState, type FileRejection } from 'react-dropzone';

import { isAccepted, isPdf } from '@/lib/accepts';
import { announce } from '@/lib/announce';
import { revokeBlobUrl } from '@/lib/blobUrls';
import { FileGoneError } from '@/lib/chosenFile';
import { isConnectionProblem } from '@/lib/connection';
import { createLimit } from '@/lib/createLimit';
import { count } from '@/lib/format';
import { looksLikePdf } from '@/lib/looksLikePdf';
import { saveCode } from '@/lib/offline';
import { drawPdfPreview } from '@/lib/pdfPreview';
import { runOperation } from '@/lib/runOperation';
import { uuid } from '@/lib/utils';
import type { UnlockOptions } from '@/service/operations/options';
import type { ToolDefinition } from '@/types/tool';
import type { FileActions, ToolFile } from '@/types/workspace';

const OFFLINE: Partial<ToolFile> = { status: 'broken', problem: 'The part that reads this file could not be downloaded. Check your connection, then add the file again.' };

/** Reading happens in one worker and drawing on the page, so a few files at once finish sooner. 2 and 4 were no faster on a desktop. */
const AT_ONCE = 3;

/** pdf.js needs all of a file at once, so only one file of this size is open at a time. */
const LARGE = 50 * 1_048_576;

const inspect = async (file: File, repairing: boolean): Promise<Partial<ToolFile>> => {
    if (file.size === 0) return { status: 'broken', problem: 'This file is empty.' };
    if (!isPdf(file)) {
        if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?|svg)$/i.test(file.name)) return { status: 'ready' };
        try {
            const { loadImagePreview } = await import('@/lib/imagePrepare');
            const { previewUrl, pages } = await loadImagePreview(file);
            return { status: 'ready', preview: previewUrl, pages: pages > 1 ? pages : null };
        } catch (error) {
            if (isConnectionProblem(error)) return OFFLINE;
            return { status: 'broken', problem: /\.hei[cf]$/i.test(file.name) ? 'This browser cannot open HEIC photos. Use Safari, or save it as JPG first.' : 'This picture could not be read.' };
        }
    }
    try {
        const { pages, preview, limited } = await drawPdfPreview(file);
        return limited ? { status: 'locked', problem: 'limits', pages, preview } : { status: 'ready', pages, preview };
    } catch (error) {
        if (error instanceof Error && error.name === 'PasswordException') return { status: 'locked' };
        if (isConnectionProblem(error)) return OFFLINE;
        if (error instanceof RangeError || error instanceof FileGoneError) return { status: 'broken', problem: 'This device could not read the file. Close other tabs, then add it again.' };
        if (!(await looksLikePdf(file).catch(() => true))) return { status: 'broken', problem: 'This does not look like a PDF. Save it as a PDF in the program that made it.' };
        return repairing ? { status: 'broken', problem: 'This PDF does not open. Repair it to see what can be saved.' } : { status: 'broken', problem: 'This PDF is damaged.', mayRepair: true };
    }
};

const named = (files: File[], one: string, many: string): string => (files.length === 1 ? `${files[0].name} ${one}` : `${files.length} files ${many}`);

export interface ToolFiles {
    files: ToolFile[];
    actions: FileActions;
    dropzone: Pick<DropzoneState, 'getRootProps' | 'getInputProps' | 'isDragActive'>;
}

/** Everything about the files of one tool: picking, checking, previews, passwords and order. */
export const useToolFiles = (tool: Pick<ToolDefinition, 'id' | 'accept' | 'maxFiles' | 'maxFileSizeMB' | 'inputNoun' | 'name'>): ToolFiles => {
    const [files, setFiles] = useState<ToolFile[]>([]);
    const current = useRef<ToolFile[]>([]);
    const inTurn = useRef(createLimit(AT_ONCE));
    const alone = useRef(createLimit(1));
    const ascending = useRef(true);
    /** Files that still wait are not read any more, and a preview that comes late is let go. */
    const gone = useRef(false);

    const update = useCallback((change: (files: ToolFile[]) => ToolFile[]) => {
        current.current = change(current.current);
        setFiles(current.current);
    }, []);

    const patch = useCallback((id: string, values: Partial<ToolFile>) => {
        if (gone.current || !current.current.some((file) => file.id === id)) {
            revokeBlobUrl(values.preview);
            return;
        }
        update((list) => list.map((file) => (file.id === id ? { ...file, ...values } : file)));
    }, [update]);

    useEffect(() => {
        // In development React leaves and comes back once, with the files that another page handed over.
        gone.current = false;
        return () => {
            gone.current = true;
            current.current.forEach((file) => revokeBlobUrl(file.preview));
        };
    }, []);

    const add = useCallback((incoming: File[]) => {
        const fitting = incoming.filter((file) => isAccepted(file, tool.accept));
        const accepted = fitting.filter(({ size }) => size <= tool.maxFileSizeMB * 1_048_576);
        // One message for all, because a full folder would cover the page with them.
        const unfit = incoming.filter((file) => !fitting.includes(file));
        if (unfit.length > 0) toast.error(`${named(unfit, 'does', 'do')} not fit here. ${tool.name} takes ${tool.inputNoun}.`);
        const large = fitting.filter((file) => !accepted.includes(file));
        if (large.length > 0) toast.error(`${named(large, 'is', 'are')} larger than ${tool.maxFileSizeMB} MB.`);
        const single = tool.maxFiles === 1;
        const room = single ? 1 : tool.maxFiles - current.current.length;
        if (accepted.length > room) toast.error(single ? 'This tool works on one file at a time.' : `You can add up to ${tool.maxFiles} files. The rest was left out.`);
        const added = accepted.slice(0, Math.max(0, room)).map((blob): ToolFile => ({
            id: uuid(), name: blob.name, blob, size: blob.size, status: 'reading', pages: null, preview: null, rotation: 0, password: '',
        }));
        if (added.length === 0) return;
        // The first files are read out with the line above them, which gets the focus.
        if (current.current.length > 0) announce(`${count(added.length, 'file')} added.`);
        update((list) => {
            if (single) list.forEach((file) => revokeBlobUrl(file.preview));
            return single ? added : [...list, ...added];
        });
        const read = (file: ToolFile) => inTurn.current(async () => {
            if (!gone.current && current.current.some(({ id }) => id === file.id)) patch(file.id, await inspect(file.blob, tool.id === 'repair'));
        });
        const reading = added.map((file) => (file.size > LARGE ? alone.current(() => read(file)) : read(file))
            .catch(() => patch(file.id, { status: 'broken', problem: 'This file could not be read.' })));
        // Not before, because the files come first.
        void Promise.all(reading).then(saveCode);
    }, [patch, tool, update]);

    const onDropRejected = useCallback((rejections: FileRejection[]) => {
        // The names decide, because some systems give no type at all.
        add(rejections.map(({ file }) => file));
    }, [add]);

    const { getRootProps, getInputProps, isDragActive, open, rootRef } = useDropzone({
        accept: tool.accept, onDropAccepted: add, onDropRejected, multiple: tool.maxFiles > 1, noClick: true, noKeyboard: true, useFsAccessApi: false,
    });

    // Files can be dropped anywhere on the page, not only on the sheet.
    useEffect(() => {
        const onDrop = ({ target, dataTransfer }: DragEvent) => {
            const dropped = [...(dataTransfer?.files ?? [])];
            if (dropped.length > 0 && rootRef.current && !rootRef.current.contains(target as Node)) add(dropped);
        };
        document.addEventListener('drop', onDrop);
        return () => document.removeEventListener('drop', onDrop);
    }, [add, rootRef]);

    const unlock = useCallback(async (id: string, password: string) => {
        const file = current.current.find((entry) => entry.id === id);
        if (!file) return null;
        try {
            const { outputs: [output] } = await runOperation('unlock', [{ name: file.name, blob: file.blob }], { passwords: [password] } satisfies UnlockOptions, { onProgress: () => { /* the card shows that it is busy */ } });
            const blob = new File([output.bytes as BlobPart], file.name, { type: 'application/pdf' });
            const { pages, preview } = await drawPdfPreview(blob);
            revokeBlobUrl(file.preview);
            patch(id, { blob, pages, preview, status: 'ready', problem: undefined, password: '' });
            return null;
        } catch (error) {
            if (isConnectionProblem(error)) return (error as Error).message;
            return file.problem === 'limits' ? 'The limits could not be removed.' : 'That password does not open it.';
        }
    }, [patch]);

    const repair = useCallback(async (id: string) => {
        const file = current.current.find((entry) => entry.id === id);
        if (!file) return false;
        try {
            const { outputs: [output], warnings = [] } = await runOperation('repair', [{ name: file.name, blob: file.blob }], {}, { onProgress: () => { /* the card shows that it is busy */ } });
            const blob = new File([output.bytes as BlobPart], file.name, { type: 'application/pdf' });
            const { pages, preview } = await drawPdfPreview(blob);
            patch(id, { blob, size: blob.size, pages, preview, status: 'ready', problem: undefined, mayRepair: undefined });
            warnings.forEach((warning) => toast(warning, { duration: 12_000 }));
            return true;
        } catch (error) {
            // Another try only helps when something did not arrive.
            patch(id, { problem: error instanceof Error && error.message ? error.message : 'This PDF could not be repaired.', mayRepair: isConnectionProblem(error) });
            return false;
        }
    }, [patch]);

    const actions = useMemo<FileActions>(() => ({
        add,
        open,
        unlock,
        repair,
        remove: (id) => update((list) => list.filter((file) => {
            if (file.id === id) revokeBlobUrl(file.preview);
            return file.id !== id;
        })),
        move: (from, to) => update((list) => {
            const next = [...list];
            const [moved] = next.splice(from, 1);
            if (moved) next.splice(Math.max(0, Math.min(next.length, to)), 0, moved);
            return next;
        }),
        rotate: (id) => update((list) => list.map((file) => (file.id === id ? { ...file, rotation: (file.rotation + 90) % 360 } : file))),
        sort: () => {
            const direction = ascending.current ? 1 : -1;
            ascending.current = !ascending.current;
            update((list) => [...list].sort((a, b) => direction * a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })));
        },
        clear: () => update((list) => {
            list.forEach((file) => revokeBlobUrl(file.preview));
            return [];
        }),
        setPassword: (id, password) => patch(id, { password }),
    }), [add, open, patch, repair, unlock, update]);

    return { files, actions, dropzone: { getRootProps, getInputProps, isDragActive } };
};
