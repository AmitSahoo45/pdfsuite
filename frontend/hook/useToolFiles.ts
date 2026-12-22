'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useDropzone, type DropzoneState, type FileRejection } from 'react-dropzone';

import { revokeBlobUrl } from '@/lib/blobUrls';
import { readTrailerEncryption } from '@/lib/pdfEncryption';
import { drawPdfPreview } from '@/lib/pdfPreview';
import { uuid } from '@/lib/utils';
import type { ToolDefinition } from '@/types/tool';
import type { FileActions, ToolFile } from '@/types/workspace';

const extensionOf = (name: string) => `.${name.split('.').pop()?.toLowerCase() ?? ''}`;

export const isPdf = (file: File): boolean => file.type === 'application/pdf' || extensionOf(file.name) === '.pdf';

/** Browsers do not know the type of every file, so the name counts too. */
export const isAccepted = (file: File, accept: Record<string, string[]>): boolean =>
    Object.entries(accept).some(([type, extensions]) => extensions.includes(extensionOf(file.name)) || (type.endsWith('/*') ? file.type.startsWith(type.slice(0, -1)) : file.type === type));

const inspect = async (file: File): Promise<Partial<ToolFile>> => {
    if (file.size === 0) return { status: 'broken', problem: 'This file is empty.' };
    if (!isPdf(file)) {
        if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?|svg)$/i.test(file.name)) return { status: 'ready' };
        try {
            const { loadImagePreview } = await import('@/lib/imagePrepare');
            const { previewUrl, pages } = await loadImagePreview(file);
            return { status: 'ready', preview: previewUrl, pages: pages > 1 ? pages : null };
        } catch {
            return { status: 'broken', problem: 'This picture could not be read.' };
        }
    }
    try {
        const { pages, preview } = await drawPdfPreview(file);
        // Opened without a password, but with limits on what may be done with it.
        const limited = readTrailerEncryption(new Uint8Array(await file.arrayBuffer())) === true;
        return limited ? { status: 'locked', problem: 'limits', pages, preview } : { status: 'ready', pages, preview };
    } catch (error) {
        const name = error instanceof Error ? error.name : '';
        if (name === 'PasswordException') return { status: 'locked' };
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
    const queue = useRef<Promise<void>>(Promise.resolve());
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

    useEffect(() => () => current.current.forEach((file) => revokeBlobUrl(file.preview)), []);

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
        // One at a time keeps memory low when many files arrive together.
        for (const file of added)
            queue.current = queue.current.then(async () => {
                if (current.current.some(({ id }) => id === file.id)) patch(file.id, await inspect(file.blob));
            }).catch(() => patch(file.id, { status: 'broken', problem: 'This file could not be read.' }));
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
            const { decryptPdf } = await import('@/service/operations/unlock');
            const bytes = await decryptPdf(new Uint8Array(await file.blob.arrayBuffer()), password);
            const blob = new File([bytes as BlobPart], file.name, { type: 'application/pdf' });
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
