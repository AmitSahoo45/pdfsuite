'use client';

import { FileCode2, Printer } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import Button from '@/components/ui/button';
import { Segmented, SelectField, TextField, Toggle } from '@/components/ui/controls';
import { TOOLS } from '@/constants/tools';
import { isAccepted } from '@/lib/accepts';
import { focusWhenLost } from '@/lib/focusWhenLost';
import { useToolRun } from '@/hook/useToolRun';
import { takeHandoff } from '@/lib/handoff';
import type { OperationContext, OperationResult } from '@/types/operation';
import { DEFAULT_WEB_PAGE_OPTIONS, type WebPageOptions } from '@/types/webPage';

import ResultView from '../ResultView';
import RunningView from '../RunningView';
import { useWorkspaceFlag } from '../ToolWorkspace';

const tool = TOOLS['html-to-pdf'];

const savePage = (url: string, options: WebPageOptions) => async ({ signal, onProgress }: OperationContext): Promise<OperationResult> => {
    onProgress({ label: 'Opening the page. This can take half a minute.', fraction: null });
    let answer: Response;
    try {
        answer = await fetch('/api/html-to-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, ...options }), signal });
    } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error('The server could not be reached. This tool needs an internet connection.');
    }
    if (!answer.ok) {
        const problem = await answer.json().catch(() => null) as { error?: string } | null;
        throw new Error(problem?.error ?? 'This page could not be saved. Try again in a minute.');
    }
    const bytes = new Uint8Array(await answer.arrayBuffer().catch((error) => {
        if (signal?.aborted) throw error;
        throw new Error('The connection broke while the PDF was on its way. Try again.');
    }));
    const title = decodeURIComponent(answer.headers.get('X-Page-Title') ?? '') || 'web page';
    return { outputs: [{ filename: `${title.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim()}.pdf`, mimeType: 'application/pdf', bytes }] };
};

const WebPage = ({ options, onOptions, onRun, message, url, onUrl, back }: { /** After a run, the address gets the focus again. */ back: boolean; options: WebPageOptions; onOptions: (patch: Partial<WebPageOptions>) => void; onRun: () => void; message: string | null; url: string; onUrl: (url: string) => void }) => {
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (url.trim()) onRun();
    };
    const long = options.pageSize === 'long';
    return (
        <form onSubmit={submit} className="space-y-6">
            <TextField label="Web address" placeholder="example.com/article" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} autoFocus={back} value={url} onChange={onUrl} error={message} alert hint="Any page that opens without signing in." />
            <div className="grid gap-5 sm:grid-cols-2">
                <SelectField
                    label="Page size" value={options.pageSize} onChange={(pageSize) => onOptions({ pageSize })}
                    options={[{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }, { value: 'a3', label: 'A3' }, { value: 'long', label: 'One long page' }]}
                />
                <Segmented label="Show the site as on a" value={options.screen} onChange={(screen) => onOptions({ screen })} options={[{ value: 'desktop', label: 'Computer' }, { value: 'tablet', label: 'Tablet' }, { value: 'phone', label: 'Phone' }]} />
                {!long && <Segmented label="Direction" value={options.landscape ? 'wide' : 'tall'} onChange={(value) => onOptions({ landscape: value === 'wide' })} options={[{ value: 'tall', label: 'Portrait' }, { value: 'wide', label: 'Landscape' }]} />}
                {!long && <Segmented label="Margin" value={options.margin} onChange={(margin) => onOptions({ margin })} options={[{ value: 'none', label: 'None' }, { value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }]} />}
            </div>
            <div className="space-y-2">
                <Toggle label="Hide cookie questions and pop-ups" checked={options.hidePopups} onChange={(hidePopups) => onOptions({ hidePopups })} />
                <Toggle label="Use the print version of the site" hint="Often without menus and colours." checked={options.look === 'print'} onChange={(print) => onOptions({ look: print ? 'print' : 'screen' })} />
            </div>
            <div>
                <Button type="submit" size="lg" disabled={!url.trim()}>Save as PDF</Button>
                <p className="mt-3 text-ink-soft">The address goes to our server, which opens the page and sends back the PDF. Neither is kept.</p>
            </div>
        </form>
    );
};

const LocalPage = ({ file, onFile }: { file: File | null; onFile: (file: File | null) => void }) => {
    const input = useRef<HTMLInputElement>(null);
    const frame = useRef<HTMLIFrameElement>(null);
    const name = useRef<HTMLParagraphElement>(null);
    const [html, setHtml] = useState('');
    const [problem, setProblem] = useState<string | null>(null);

    useEffect(() => {
        if (!file) return;
        let gone = false;
        file.text().then((text) => { if (!gone) setHtml(text); }).catch(() => { if (!gone) setProblem('This file could not be read.'); });
        return () => { gone = true; };
    }, [file]);
    // The button that chose the file goes away with the empty sheet.
    useEffect(() => { if (file) focusWhenLost(name.current); }, [file]);
    const choose = (chosen: File | undefined) => {
        if (!chosen) return;
        if (!isAccepted(chosen, tool.accept)) { setProblem('This is not an HTML file.'); return; }
        if (chosen.size > tool.maxFileSizeMB * 1024 * 1024) { setProblem(`This file is larger than ${tool.maxFileSizeMB} MB.`); return; }
        setProblem(null);
        onFile(chosen);
    };
    const print = () => {
        const page = frame.current?.contentWindow;
        if (!page) return;
        // The print dialog takes the file name from the title of this window.
        const title = document.title;
        document.title = (page.document.title || file?.name || 'page').replace(/\.html?$/i, '');
        page.focus();
        page.print();
        document.title = title;
    };

    return (
        <div onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); choose(event.dataTransfer.files[0]); }}>
            <input ref={input} type="file" accept=".html,.htm,text/html" className="sr-only" tabIndex={-1} aria-label="Choose an HTML file" onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ''; }} />
            {!file ? (
                <div className="flex min-h-64 flex-col items-center justify-center gap-4 rounded-md bg-well p-6 text-center">
                    <Button size="lg" onClick={() => input.current?.click()}><FileCode2 className="size-5" aria-hidden="true" />Choose an HTML file</Button>
                    <p>or drop it here</p>
                    <p className="text-ink-soft">The file stays on this device.</p>
                </div>
            ) : (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <p ref={name} tabIndex={-1} className="mr-auto min-w-0 truncate font-semibold outline-none">{file.name}</p>
                        <Button look="quiet" size="sm" onClick={() => input.current?.click()}>Other file</Button>
                        <Button onClick={print} disabled={!html}><Printer className="size-5" aria-hidden="true" />Save as PDF</Button>
                    </div>
                    {/* No scripts may run in here, so the page can only be looked at and printed. */}
                    <iframe ref={frame} title={`Preview of ${file.name}`} sandbox="allow-same-origin allow-modals" srcDoc={html} className="h-[60dvh] w-full border-2 border-rule bg-white" />
                    <p className="text-ink-soft">Your print dialog opens. Choose “Save as PDF” as the printer. Scripts do not run, and pictures or styles only show when they are inside the file.</p>
                </div>
            )}
            {problem && <p role="alert" className="mt-3 text-danger">{problem}</p>}
        </div>
    );
};

const HtmlToPdf = () => {
    const [source, setSource] = useState<'web' | 'file'>('web');
    const [url, setUrl] = useState('');
    const [file, setFile] = useState<File | null>(null);
    const [options, setOptions] = useState(DEFAULT_WEB_PAGE_OPTIONS);
    const [ran, setRan] = useState(false);
    const { state, start, cancel, reset } = useToolRun();
    useWorkspaceFlag(state.phase === 'running' || state.phase === 'done' || file !== null);

    useEffect(() => {
        const handed = takeHandoff().find((entry) => isAccepted(entry, tool.accept));
        if (handed) { setFile(handed); setSource('file'); }
    }, []);

    if (state.phase === 'running') return <RunningView id={tool.id} progress={state.progress} onCancel={cancel} />;
    if (state.phase === 'done') return <ResultView tool={tool} run={state.run} onAgain={reset} onRestart={() => { reset(); setUrl(''); }} />;
    return (
        <div className="sheet-fold max-w-4xl space-y-6 bg-sheet p-5 text-ink sm:p-8" style={{ ['--fold' as string]: '44px' }}>
            <div className="max-w-sm"><Segmented label="What do you have?" value={source} onChange={(next) => { setRan(false); setSource(next); }} options={[{ value: 'web', label: 'Web address' }, { value: 'file', label: 'HTML file' }]} /></div>
            {source === 'web'
                ? <WebPage options={options} onOptions={(patch) => setOptions((old) => ({ ...old, ...patch }))} url={url} onUrl={setUrl} message={state.phase === 'failed' ? state.message : null} back={ran} onRun={() => { setRan(true); void start(savePage(url.trim(), options), 0); }} />
                : <LocalPage file={file} onFile={setFile} />}
        </div>
    );
};

export default HtmlToPdf;
