'use client';

import { Download, FileArchive, FileText, Share2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'react-hot-toast';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import Button, { buttonClass } from '@/components/ui/button';
import { TOOLS, toolPath } from '@/constants/tools';
import type { FinishedRun, ResultFile } from '@/hook/useToolRun';
import { isAccepted } from '@/lib/accepts';
import { revokeBlobUrl } from '@/lib/blobUrls';
import { createLimit } from '@/lib/createLimit';
import { count, formatBytes } from '@/lib/format';
import { setHandoff } from '@/lib/handoff';
import { drawPdfPreview } from '@/lib/pdfPreview';
import { cn } from '@/lib/utils';
import type { ToolDefinition } from '@/types/tool';

const cleanName = (name: string) => name.replace(/[\\/:*?"<>|]/g, ' ').trim();

const saveBlob = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/** A split can end in 60 rows, and each one opens its file. */
const inTurn = createLimit(3);

const usePreview = (file: ResultFile, edge: number): string | null => {
    const [url, setUrl] = useState<string | null>(file.mimeType.startsWith('image/') && file.mimeType !== 'image/jp2' ? file.url : null);
    useEffect(() => {
        if (file.mimeType !== 'application/pdf') return;
        let gone = false;
        let made: string | null = null;
        inTurn(async () => {
            if (gone) return;
            made = (await drawPdfPreview(file.blob, edge)).preview;
            if (gone) revokeBlobUrl(made);
            else setUrl(made);
        }).catch(() => { /* a file with a password has no preview */ });
        return () => { gone = true; revokeBlobUrl(made); };
    }, [edge, file]);
    return url;
};

const Preview = ({ file, edge, className }: { file: ResultFile; edge: number; className?: string }) => {
    const url = usePreview(file, edge);
    return url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={url} alt={`Preview of ${file.filename}`} className={cn('bg-white object-contain', className)} />
        : <span className={cn('flex items-center justify-center', className)}><FileText className="size-12 text-ink-faint" strokeWidth={1.4} aria-hidden="true" /></span>;
};

const NameField = ({ file, name, onName }: { file: ResultFile; name: string; onName: (name: string) => void }) => {
    const dot = file.filename.lastIndexOf('.');
    const extension = dot > 0 ? file.filename.slice(dot) : '';
    return (
        <span className="flex min-w-0 items-baseline rounded-md border-2 border-transparent px-1.5 hover:border-rule-strong focus-within:border-ink">
            <input
                // The size is for browsers that do not fit a field to its text yet.
                aria-label="File name" value={name} size={name.length || 1} spellCheck={false} onChange={(event) => onName(event.target.value)}
                className="field-sizing-content min-w-6 max-w-full truncate bg-transparent py-1 font-semibold focus:outline-none"
            />
            <span className="shrink-0 text-ink-soft">{extension}</span>
        </span>
    );
};

const ROW_LIMIT = 60;

interface ResultViewProps {
    tool: ToolDefinition;
    run: FinishedRun;
    onAgain: () => void;
    onRestart: () => void;
    children?: ReactNode;
    childrenFirst?: boolean;
}

const ResultView = ({ tool, run, onAgain, onRestart, children, childrenFirst = false }: ResultViewProps) => {
    const router = useRouter();
    const heading = useRef<HTMLHeadingElement>(null);
    const [names, setNames] = useState(() => run.files.map(({ filename }) => filename.replace(/\.[^.]+$/, '')));
    const [zipping, setZipping] = useState(false);
    const [canShare, setCanShare] = useState(false);

    const files = useMemo(() => run.files.map((file, index) => {
        const dot = file.filename.lastIndexOf('.');
        return { ...file, filename: `${cleanName(names[index]) || 'file'}${dot > 0 ? file.filename.slice(dot) : ''}` };
    }), [names, run.files]);
    const asFiles = () => files.map((file) => new File([file.blob], file.filename, { type: file.mimeType }));

    useEffect(() => {
        heading.current?.focus({ preventScroll: true });
        const sample = run.files.slice(0, 10).map((file) => new File([file.blob], file.filename, { type: file.mimeType }));
        setCanShare(run.files.length <= 10 && window.matchMedia('(pointer: coarse)').matches && Boolean(navigator.canShare?.({ files: sample })));
    }, [run.files]);

    const saveAll = async () => {
        setZipping(true);
        try {
            const [{ zipBlobs }, { uniqueNames }] = await Promise.all([import('@/service/zipService'), import('@/lib/uniqueNames')]);
            saveBlob(await zipBlobs(uniqueNames(files)), `${tool.slug}.zip`);
        } catch {
            toast.error('The ZIP could not be made. Download the files one by one.');
        } finally {
            setZipping(false);
        }
    };

    const next = tool.next.map((id) => TOOLS[id]).filter((candidate) => {
        const inputs = asFiles();
        return inputs.length <= Math.max(1, candidate.maxFiles) && inputs.every((file) => isAccepted(file, candidate.accept));
    });

    const [first] = files;
    const single = files.length === 1;
    return (
        <div className="grid gap-6 text-ink lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="min-w-0 space-y-6">
                {childrenFirst && children}
                <section className="bg-sheet p-5 sm:p-8">
                    <h2 ref={heading} tabIndex={-1} className="type-title text-3xl outline-none">{single ? 'Your file is ready' : `${count(files.length, 'file')} ready`}</h2>
                    {run.facts.length > 0 && (
                        <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
                            {run.facts.map((fact) => (
                                <div key={fact.label} className="flex gap-2"><dt className="text-ink-soft">{fact.label}:</dt><dd className="font-semibold">{fact.value}</dd></div>
                            ))}
                        </dl>
                    )}
                    {run.warnings.length > 0 && (
                        <ul className="mt-4 space-y-1 rounded-md bg-warn-soft p-3.5">
                            {run.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                        </ul>
                    )}

                    {single && first ? (
                        <div className="mt-6 flex flex-col gap-6 sm:flex-row sm:items-center">
                            <div className="flex h-60 shrink-0 items-center justify-center bg-well p-4 sm:w-56"><Preview file={run.files[0]} edge={640} className="max-h-full max-w-full" /></div>
                            <div className="min-w-0 space-y-4">
                                <div className="-ml-2"><NameField file={first} name={names[0]} onName={(name) => setNames([name])} /></div>
                                <p className="text-ink-soft">{formatBytes(first.size)}</p>
                                <div className="flex flex-wrap gap-2.5">
                                    <a href={first.url} download={first.filename} className={buttonClass('primary', 'lg')}><Download className="size-5" aria-hidden="true" />Download</a>
                                    {/^(application\/pdf|image\/|text\/)/.test(first.mimeType) && <a href={first.url} target="_blank" rel="noreferrer" className={buttonClass('secondary', 'lg')}>Open</a>}
                                </div>
                            </div>
                        </div>
                    ) : (
                        <>
                            <Button size="lg" className="mt-6" onClick={saveAll} disabled={zipping}><FileArchive className="size-5" aria-hidden="true" />{zipping ? 'Packing' : 'Download all as ZIP'}</Button>
                            <ul className="mt-5 divide-y divide-rule">
                                {files.slice(0, ROW_LIMIT).map((file, index) => (
                                    <li key={file.url} className="flex items-center gap-3 py-2.5 [contain-intrinsic-size:auto_4.75rem] [content-visibility:auto]">
                                        <span className="flex size-14 shrink-0 items-center justify-center bg-well p-1"><Preview file={run.files[index]} edge={120} className="max-h-full max-w-full" /></span>
                                        <span className="min-w-0 flex-1">
                                            <NameField file={file} name={names[index]} onName={(name) => setNames((all) => all.map((old, at) => (at === index ? name : old)))} />
                                            <span className="block px-2 text-[0.95rem] text-ink-soft">{formatBytes(file.size)}</span>
                                        </span>
                                        <a href={file.url} download={file.filename} aria-label={`Download ${file.filename}`} title="Download" className={cn(buttonClass('quiet'), 'px-3 -outline-offset-3')}><Download className="size-5" aria-hidden="true" /></a>
                                    </li>
                                ))}
                            </ul>
                            {files.length > ROW_LIMIT && <p className="mt-3 text-ink-soft">And {files.length - ROW_LIMIT} more in the ZIP.</p>}
                        </>
                    )}
                    {canShare && <Button look="secondary" className="mt-4" onClick={() => navigator.share({ files: asFiles() }).catch(() => { /* closed by the user */ })}><Share2 className="size-5" aria-hidden="true" />Share</Button>}
                </section>
                {!childrenFirst && children}
            </div>

            <aside className="space-y-6">
                {next.length > 0 && (
                    <section className="bg-sheet p-5">
                        <h2 className="type-title text-xl">Continue with</h2>
                        <ul className="mt-2">
                            {next.map((candidate) => (
                                <li key={candidate.id} data-stock={candidate.id === tool.id ? undefined : 'white'}>
                                    <button
                                        type="button" onClick={() => { setHandoff(asFiles()); router.push(toolPath(candidate.id)); }}
                                        className="glyph-host flex w-full items-center gap-3 rounded-md px-1.5 py-2 text-left text-ink hover:bg-well"
                                    >
                                        <ToolGlyph id={candidate.id} className="h-9 w-12 shrink-0" />
                                        {candidate.name}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                <div className="flex flex-col gap-2.5 text-on-band">
                    <Button look="secondary" onClick={onAgain}>Change the options</Button>
                    <Button look="quiet" className="text-on-band" onClick={onRestart}>Start again with other files</Button>
                </div>
            </aside>
        </div>
    );
};

export default ResultView;
