'use client';

import { useEffect, useState } from 'react';

import { ChoiceList } from '@/components/ui/controls';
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

let asked: Promise<boolean> | null = null;
const askCloud = () => {
    asked ??= fetch('/api/ai').then(async (answer) => answer.ok && Boolean((await answer.json() as { cloud?: boolean }).cloud)).catch(() => { asked = null; return false; });
    return asked;
};

export interface EngineOptions {
    /** Null while nothing here can do the work, undefined while that is being found out. */
    engine: Engine | null | undefined;
}

/** Shows where the work can happen and keeps the choice valid. */
export const EnginePicker = ({ engine, onEngine, device, limit }: { engine: EngineOptions['engine']; onEngine: (engine: Engine | null) => void; device: boolean | null; limit: number }) => {
    const [cloud, setCloud] = useState<boolean | null>(null);
    useEffect(() => { void askCloud().then(setCloud); }, []);
    const ready = device !== null && cloud !== null;
    const valid = (engine === 'device' && device) || (engine === 'cloud' && cloud);
    useEffect(() => {
        if (ready && !valid && engine !== null) onEngine(device ? 'device' : null);
        // The cloud is never chosen for someone; they pick it themselves.
        if (ready && engine === null && device) onEngine('device');
    }, [device, engine, onEngine, ready, valid]);

    if (!ready) return <p className="text-ink-soft" role="status">Checking what this browser can do.</p>;
    if (!device && !cloud) return (
        <div className="rounded-md bg-warn-soft p-3.5">
            <p className="font-semibold">This browser cannot do this</p>
            <p className="mt-1">The tool uses the AI that is built into Chrome for computers, version 138 or later, on a machine with enough memory. Open this page there. For another language, Chrome may also not know this pair.</p>
        </div>
    );
    return (
        <ChoiceList
            label="Where should the AI run?" value={engine ?? ''} onChange={(value) => onEngine(value as Engine)}
            options={[
                ...(device ? [{ value: 'device', label: 'On this device', hint: 'Nothing is sent. Chrome gets its AI model the first time.' }] : []),
                ...(cloud ? [{ value: 'cloud', label: 'In the cloud', hint: `Better results. The text of up to ${Math.round(limit / 2500)} pages goes to an AI provider through our server. The file and its pictures stay here. We keep nothing; the provider may store the text for up to 30 days.` }] : []),
            ]}
        />
    );
};
