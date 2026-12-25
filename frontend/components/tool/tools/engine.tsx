'use client';

import { useEffect } from 'react';

import { ChoiceList } from '@/components/ui/controls';
import { KEPT_BY_ANTHROPIC } from '@/constants/cloud';
import { runOperation } from '@/lib/runOperation';
import type { DocumentText, Engine } from '@/types/ai';
import type { OperationContext, OperationFile } from '@/types/operation';

const texts = new WeakMap<Blob, Promise<DocumentText>>();

/** Reads each file once: for the language guess in the panel, and again when the tool runs. */
export const readDocumentText = (file: OperationFile, context: OperationContext = { onProgress: () => { } }): Promise<DocumentText> => {
    const known = texts.get(file.blob);
    if (known) return known;
    const reading = runOperation('document-text', [file], null, context).then(({ details }) => {
        const text = details as DocumentText;
        if (text.segments.length === 0) throw new Error('This PDF has no text. If it is a scan, run OCR on it first.');
        return text;
    });
    texts.set(file.blob, reading);
    reading.catch(() => texts.delete(file.blob));
    return reading;
};

/** Known since the site was built. The key itself stays on the server. */
export const CLOUD = process.env.CLOUD_AI === 'on';

export interface EngineOptions {
    /** Null when the visitor has to choose, or when nothing here can do the work. Undefined while that is being found out. */
    engine: Engine | null | undefined;
    /** What the visitor chose, or saw chosen: this device never turns into the cloud by itself. */
    picked?: Engine;
}

interface EnginePickerProps {
    options: EngineOptions;
    onChange: (patch: EngineOptions) => void;
    /** Whether the AI of this browser can do it. Null while the browser finds out: the first time that can take a minute. */
    device: boolean | null;
    /** What the browser downloads before its AI can start. */
    download: string;
    /** Which browsers and computers have such an AI. */
    needs: string;
    /** Most text for the cloud, in bytes. */
    limit: number;
}

const engineFor = (picked: Engine | undefined, device: boolean | null): Engine | null | undefined => {
    if (picked === 'cloud' && CLOUD) return 'cloud';
    if (device === null) return undefined;
    if (device) return 'device';
    return CLOUD && picked !== 'device' ? 'cloud' : null;
};

/** Shows where the work can happen. Someone who does not choose gets this device when it can do it. */
export const EnginePicker = ({ options: { engine, picked }, onChange, device, download, needs, limit }: EnginePickerProps) => {
    const next = engineFor(picked, device);
    useEffect(() => {
        if (engine !== next) onChange({ engine: next, ...(next === 'device' ? { picked: next } : {}) });
    }, [engine, next, onChange]);

    if (!CLOUD && device === null) return <p className="text-ink-soft" role="status">Checking whether this browser has its own AI. The first time that can take a minute.</p>;
    if (!CLOUD && !device) return (
        <div className="rounded-md bg-warn-soft p-3.5">
            <p className="font-semibold">This browser cannot do this</p>
            <p className="mt-1">{needs}</p>
        </div>
    );
    return (
        <ChoiceList
            label="Where should the AI run?" value={engine ?? ''} onChange={(value) => onChange({ engine: value as Engine, picked: value as Engine })}
            options={[
                { value: 'device', label: 'On this device', disabled: !device, hint: device ? `Nothing is sent. ${download}` : device === null ? 'Checking this browser. The first time that can take a minute.' : `This browser cannot do this. ${needs}` },
                ...(CLOUD ? [{ value: 'cloud', label: 'In the cloud, with Claude', hint: `Better results, up to a daily limit. The text of up to ${Math.round(limit / 2500)} pages in English, or about ${Math.round(limit / 7500)} in Hindi, goes through our server to Anthropic, the maker of Claude. The file and its pictures stay here. We keep none of it. ${KEPT_BY_ANTHROPIC}` }] : []),
            ]}
        />
    );
};
