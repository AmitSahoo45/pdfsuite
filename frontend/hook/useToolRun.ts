'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { revokeBlobUrl } from '@/lib/blobUrls';
import { isAbortError } from '@/service/processing';
import type { OperationContext, OperationFact, OperationProgress, OperationResult } from '@/types/operation';

export interface ResultFile {
    filename: string;
    mimeType: string;
    size: number;
    blob: Blob;
    url: string;
}

export interface FinishedRun {
    files: ResultFile[];
    warnings: string[];
    facts: OperationFact[];
    details: unknown;
    sourceSize: number;
}

export type RunState =
    | { phase: 'idle' }
    | { phase: 'running'; progress: OperationProgress }
    | { phase: 'done'; run: FinishedRun }
    | { phase: 'failed'; message: string };

/** Runs one job at a time and owns the addresses of the files it made. */
export const useToolRun = () => {
    const [state, setState] = useState<RunState>({ phase: 'idle' });
    const controller = useRef<AbortController | null>(null);
    const urls = useRef<string[]>([]);

    const release = useCallback(() => {
        urls.current.forEach(revokeBlobUrl);
        urls.current = [];
    }, []);

    useEffect(() => () => {
        controller.current?.abort();
        release();
    }, [release]);

    const start = useCallback(async (work: (context: OperationContext) => Promise<OperationResult>, sourceSize: number) => {
        controller.current?.abort();
        const own = new AbortController();
        controller.current = own;
        setState({ phase: 'running', progress: { label: 'Getting ready', fraction: null } });
        try {
            const result = await work({
                signal: own.signal,
                onProgress: (progress) => { if (controller.current === own) setState({ phase: 'running', progress }); },
            });
            if (controller.current !== own) return;
            release();
            const files = result.outputs.map(({ filename, mimeType, bytes }) => {
                const blob = new Blob([bytes as BlobPart], { type: mimeType });
                const url = URL.createObjectURL(blob);
                urls.current.push(url);
                return { filename, mimeType, blob, url, size: blob.size };
            });
            setState({ phase: 'done', run: { files, warnings: result.warnings ?? [], facts: result.facts ?? [], details: result.details, sourceSize } });
        } catch (error) {
            if (controller.current !== own) return;
            setState(isAbortError(error) ? { phase: 'idle' } : { phase: 'failed', message: error instanceof Error && error.message ? error.message : 'This file could not be processed.' });
        }
    }, [release]);

    const cancel = useCallback(() => {
        controller.current?.abort();
        controller.current = null;
        setState({ phase: 'idle' });
    }, []);

    const reset = useCallback(() => {
        release();
        setState({ phase: 'idle' });
    }, [release]);

    return { state, start, cancel, reset };
};
