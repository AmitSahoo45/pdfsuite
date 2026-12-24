'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useDropzone, type DropzoneState, type FileRejection } from 'react-dropzone';

import { isAccepted, isPdf } from '@/lib/accepts';
import { revokeBlobUrl } from '@/lib/blobUrls';
import { isConnectionProblem } from '@/lib/connection';
import { createLimit } from '@/lib/createLimit';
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

const inspect = async (file: File): Promise<Partial<ToolFile>> => {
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
        if (error instanceof RangeError || (error instanceof DOMException && error.name === 'NotReadableError')) return { status: 'broken', problem: 'This device could not read the file. Close other tabs, then add it again.' };
        return { status: 'broken', problem: 'This PDF is damaged. Repair PDF may be able to save it.' };
    }
};

export interface ToolFiles {
    files: ToolFile[];
    actions: FileActions;
    dropzone: Pick<DropzoneState, 'getRootProps' | 'getInputProps' | 'isDragActive'>;
}

/** Everything about the files of one tool: picking, checking, previews, passwords and order. */
export const useToolFiles = (tool: Pick<ToolDefinition, 'accept' | 'maxFiles' | 'maxFileSizeMB' | 'inputNoun' | 'name'>): ToolFiles => {
    const [files, setFiles] = useState<ToolFile[]>([]);
    const current = useRef<ToolFile[]>([]);
    const inTurn = useRef(createLimit(AT_ONCE));
    const alone = useRef(createLimit(1));
    const ascending = useRef(true);

    const update = useCallback((change: (files: ToolFile[]) => ToolFile[]) => {
        current.current = change(current.current);
        setFiles(current.current);
    }, []);

    const patch = useCallback((id: string, values: Partial<ToolFile>) => {
        if (!current.current.some((file) => file.id === id)) {
            revokeBlobUrl(values.preview);
            return;
        }
        update((list) => list.map((file) => (file.id === id ? { ...file, ...values } : file)));
    }, [update]);

    useEffect(() => () => {
        current.current.forEach((file) => revokeBlobUrl(file.preview));
        // Files that still wait are not read any more, and a preview that comes late is let go.
        current.current = [];
    }, []);

    const add = useCallback((incoming: File[]) => {
        const accepted: File[] = [];
        for (const file of incoming) {
            if (!isAccepted(file, tool.accept)) toast.error(`${file.name} does not fit here. ${tool.name} takes ${tool.inputNoun}.`);
            else if (file.size > tool.maxFileSizeMB * 1_048_576) toast.error(`${file.name} is larger than ${tool.maxFileSizeMB} MB.`);
            else accepted.push(file);
        }
        const single = tool.maxFiles === 1;
        const room = single ? 1 : tool.maxFiles - current.current.length;
        if (accepted.length > room) toast.error(single ? 'This tool works on one file at a time.' : `You can add up to ${tool.maxFiles} files. The rest was left out.`);
        const added = accepted.slice(0, Math.max(0, room)).map((blob): ToolFile => ({
            id: uuid(), name: blob.name, blob, size: blob.size, status: 'reading', pages: null, preview: null, rotation: 0, password: '',
        }));
        if (added.length === 0) return;
        update((list) => {
            if (single) list.forEach((file) => revokeBlobUrl(file.preview));
            return single ? added : [...list, ...added];
        });
        const read = (file: ToolFile) => inTurn.current(async () => {
            if (current.current.some(({ id }) => id === file.id)) patch(file.id, await inspect(file.blob));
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

    const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
        accept: tool.accept, onDropAccepted: add, onDropRejected, multiple: tool.maxFiles > 1, noClick: true, noKeyboard: true, useFsAccessApi: false,
    });

    const unlock = useCallback(async (id: string, password: string) => {
        const file = current.current.find((entry) => entry.id === id);
        if (!file) return false;
        try {
            const { outputs: [output] } = await runOperation('unlock', [{ name: file.name, blob: file.blob }], { passwords: [password] } satisfies UnlockOptions, { onProgress: () => { /* the card shows that it is busy */ } });
            const blob = new File([output.bytes as BlobPart], file.name, { type: 'application/pdf' });
            const { pages, preview } = await drawPdfPreview(blob);
            revokeBlobUrl(file.preview);
            patch(id, { blob, pages, preview, status: 'ready', problem: undefined, password: '' });
            return true;
        } catch {
            return false;
        }
    }, [patch]);

    const actions = useMemo<FileActions>(() => ({
        add,
        open,
        unlock,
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
    }), [add, open, patch, unlock, update]);

    return { files, actions, dropzone: { getRootProps, getInputProps, isDragActive } };
};
