'use client';

import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { placeItem, showPanel } from '@/components/edit/focus';
import Button from '@/components/ui/button';
import { TOOLS } from '@/constants/tools';
import { useOneAtATime } from '@/hook/useOneAtATime';
import { announce } from '@/lib/announce';
import { focusCard } from '@/lib/focusCard';
import { readPicture } from '@/lib/pickPicture';
import { uuid } from '@/lib/utils';
import type { PanelProps, ToolUi } from '@/types/workspace';

import SignatureMaker from '../SignatureMaker';
import ToolWorkspace from '../ToolWorkspace';
import { SelectedPanel, editorStage } from './editor';
import * as edit from './editorState';
import { EMPTY_EDITOR, toEditOptions, type EditorState } from './editorState';

const STORE = 'pdfsuite-signatures';

const readSaved = (): string[] => {
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
        return Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === 'string' && entry.startsWith('data:image/png')) : [];
    } catch {
        return [];
    }
};

const writeSaved = (saved: string[]) => {
    try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* storage is full or not allowed */ }
};

const toDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

const toBlob = (url: string) => new Blob([Uint8Array.from(atob(url.split(',')[1]), (letter) => letter.charCodeAt(0))], { type: 'image/png' });

const Panel = ({ options, onChange, files }: PanelProps<EditorState>) => {
    const [mine, setMine] = useState<string[]>([]);
    const [made, setMade] = useState(0);
    const saved = useRef<HTMLUListElement>(null);
    const oneAtATime = useOneAtATime();
    // Reading a picture takes a moment, and the page can change in it.
    const state = useRef(options);
    state.current = options;
    useEffect(() => setMine(readSaved()), []);

    const put = (values: Partial<EditorState>) => placeItem(values.selectedId, () => onChange(values));
    const place = async (blob: Blob) => {
        const picture = await readPicture(blob);
        put(edit.addPicture(state.current, picture, { share: 0.32, signature: true }));
    };
    const onDone = async (blob: Blob, remember: boolean) => {
        const url = await toDataUrl(blob);
        setMine((old) => [url, ...old].slice(0, 6));
        if (remember) writeSaved([url, ...readSaved()].slice(0, 6));
        await place(blob);
        // The next one begins with an empty pad.
        setMade((count) => count + 1);
    };
    const forget = (url: string) => {
        setMine((old) => old.filter((entry) => entry !== url));
        writeSaved(readSaved().filter((entry) => entry !== url));
        focusCard(mine.length > 1 ? saved.current : null, mine.indexOf(url), document.querySelector<HTMLElement>('#tool-panel :checked'));
        announce('Signature forgotten.');
    };
    const write = (content: string) => {
        const size = edit.pageSize(options);
        const shift = edit.stagger(options);
        // Twice as far down, because a line of text is higher than one step.
        put(edit.add(options, [{ id: uuid(), kind: 'text', pageIndex: options.page, x: (size.width * 0.4) + shift, y: Math.min((size.height * 0.6) + (shift * 2), size.height - 22), width: 150, height: 22, rotation: 0, opacity: 1, content, fontSize: 13, color: '#0a0a0a', bold: false, align: 'left' }]));
    };
    if (files[0]?.status !== 'ready') return <p>Open the file first.</p>;
    return (
        <div>
            {options.selectedId && (
                <div className="space-y-4">
                    <SelectedPanel options={options} onChange={onChange} />
                    <Button look="quiet" size="sm" onClick={() => showPanel(() => onChange({ selectedId: null }))}>Back to signatures</Button>
                </div>
            )}
            {/* Only hidden, so a signature that is half done is still there afterwards. */}
            <div hidden={options.selectedId !== null} className="space-y-5">
                {mine.length > 0 && (
                    <section>
                        <h2 className="mb-1.5 font-semibold">Click to place</h2>
                        <ul ref={saved} className="grid grid-cols-2 gap-2">
                            {mine.map((url) => (
                                <li key={url} className="relative">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <button type="button" onClick={() => void oneAtATime(() => place(toBlob(url)))} aria-label="Place this signature" className="flex h-20 w-full items-center justify-center rounded-md border-2 border-rule bg-white p-2 hover:border-action"><img src={url} alt="" className="max-h-full max-w-full" /></button>
                                    <button type="button" data-remove onClick={() => forget(url)} aria-label="Forget this signature" className="absolute right-0.5 top-0.5 flex size-7 items-center justify-center rounded-md bg-white text-[#001489] hover:bg-[#ffe0e6]"><X className="size-4" aria-hidden="true" /></button>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                <SignatureMaker key={made} onDone={onDone} />
                <div className="flex flex-wrap gap-1.5">
                    <Button look="secondary" size="sm" onClick={() => write(new Date().toLocaleDateString())}>Add the date</Button>
                    <Button look="secondary" size="sm" onClick={() => write('\u2713')}>Add a tick</Button>
                </div>
                <p className="text-[0.95rem] text-ink-soft">This puts a picture of your signature on the page. It is not a certificate-based digital signature.</p>
            </div>
        </div>
    );
};

const ui: ToolUi<EditorState> = {
    defaults: EMPTY_EDITOR,
    action: 'Save signed PDF',
    wide: true,
    problem: (_files, { overlays }) => (overlays.length === 0 ? 'Place a signature on a page first.' : null),
    prepare: toEditOptions,
    Stage: editorStage('sign'), Panel,
};

const Sign = () => <ToolWorkspace tool={TOOLS.sign} ui={ui} />;

export default Sign;
