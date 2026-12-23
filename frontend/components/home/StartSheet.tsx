'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import Button from '@/components/ui/button';
import { TOOLS, getToolGroup, toolPath } from '@/constants/tools';
import { isAccepted } from '@/lib/accepts';
import { count, formatBytes } from '@/lib/format';
import { saveCode, takeSharedFiles } from '@/lib/offline';
import { setHandoff } from '@/lib/handoff';
import { suggestTools, type Suggestion } from '@/lib/suggestTools';
import { warmHome } from '@/lib/warmUp';
import { whenIdle } from '@/lib/whenIdle';

/** More files than this are taken along, but not looked at. */
const LOOK_AT = 30;

interface Found {
    files: File[];
    pages: number | null;
    suggestions: Suggestion[] | null;
}

/** Drop anything here: the files are read on the device and the tools that fit are offered with a reason. */
const StartSheet = () => {
    const router = useRouter();
    const [found, setFound] = useState<Found | null>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const latest = useRef<File[] | null>(null);

    useEffect(() => whenIdle(warmHome), []);

    const look = async (files: File[]) => {
        if (files.length === 0) return;
        latest.current = files;
        setFound({ files, pages: null, suggestions: null });
        const { readFacts } = await import('@/lib/readFacts');
        const facts = [];
        // One after another, so that many large files do not fill the memory.
        for (const file of files.slice(0, LOOK_AT)) facts.push(await readFacts(file));
        saveCode();
        if (latest.current !== files) return;
        setFound({ files, pages: facts.every(({ pages }) => pages !== null) && files.length <= LOOK_AT ? facts.reduce((sum, { pages }) => sum + (pages ?? 0), 0) : null, suggestions: suggestTools(facts) });
    };

    const { getRootProps, getInputProps, isDragActive, open } = useDropzone({ onDrop: (files) => { void look(files); }, noClick: true, noKeyboard: true, useFsAccessApi: false });

    const ready = found?.suggestions != null;
    useEffect(() => { if (ready) heading.current?.focus({ preventScroll: true }); }, [ready]);

    // Files that arrive with "Open with" on a computer or from the share menu of a phone.
    const lookAt = useRef(look);
    useEffect(() => { lookAt.current = look; });
    useEffect(() => {
        const { launchQueue } = window as unknown as { launchQueue?: { setConsumer: (consumer: (launch: { files?: FileSystemFileHandle[] }) => void) => void } };
        launchQueue?.setConsumer(({ files }) => {
            if (files?.length) void Promise.all(files.map((handle) => handle.getFile())).then((list) => lookAt.current(list));
        });
        if (new URLSearchParams(window.location.search).has('shared')) {
            window.history.replaceState(null, '', '/');
            void takeSharedFiles().then((list) => lookAt.current(list));
        }
    }, []);

    const go = (id: Suggestion['id']) => {
        if (!found) return;
        setHandoff(found.files.filter((file) => isAccepted(file, TOOLS[id].accept)));
        router.push(toolPath(id));
    };
    const clear = () => { latest.current = null; setFound(null); };

    return (
        <div {...getRootProps()} className="relative mx-3 mb-6 mt-3 outline-none sm:mx-6">
            <span aria-hidden="true" className="absolute inset-0 origin-bottom-left rotate-[5deg] bg-paper-canary motion-safe:animate-[copy-out_0.7s_cubic-bezier(0.2,1.1,0.4,1)_0.15s_backwards]" />
            <span aria-hidden="true" className="absolute inset-0 origin-bottom-left rotate-[2.4deg] bg-paper-pink motion-safe:animate-[copy-out_0.7s_cubic-bezier(0.2,1.1,0.4,1)_0.15s_backwards]" />
            <div className="sheet-fold flex min-h-[25rem] flex-col bg-sheet p-6 text-ink sm:p-8" style={{ ['--fold' as string]: '52px' }}>
                <input {...getInputProps()} aria-label="Choose files" />
                {found === null ? (
                    <div className="flex flex-1 flex-col items-start justify-center gap-5">
                        <h2 className="type-title max-w-80 text-3xl">{isDragActive ? 'Let go, and we will take a look' : <>Not sure which tool? <span className="block">Drop your files here</span></>}</h2>
                        <p className="max-w-80 text-ink-soft">They are read on this device, and you see what you can do with them.</p>
                        <Button size="lg" onClick={open}>Choose files</Button>
                    </div>
                ) : (
                    <>
                        <div className="pr-12">
                            <h2 ref={heading} tabIndex={-1} className="type-title truncate text-2xl outline-none">{found.files.length === 1 ? found.files[0].name : `${found.files.length} files`}</h2>
                            <p className="mt-1 text-ink-soft" role="status">
                                {found.pages ? `${count(found.pages, 'page')}, ` : ''}{formatBytes(found.files.reduce((sum, file) => sum + file.size, 0))}{ready ? '' : '. Taking a look'}
                            </p>
                        </div>
                        {found.suggestions?.length === 0 && <p className="mt-6">No tool here opens this kind of file. PDFs, pictures, Word, Excel, PowerPoint and HTML files work.</p>}
                        <ul className="-mx-3 mt-4 flex-1">
                            {found.suggestions?.map(({ id, reason }) => (
                                <li key={id} data-stock={getToolGroup(id).stock}>
                                    <button type="button" onClick={() => go(id)} className="glyph-host flex w-full items-center gap-4 rounded-md px-3 py-2 text-left hover:bg-band focus-visible:bg-band">
                                        <ToolGlyph id={id} className="h-10 w-13 shrink-0" />
                                        <span className="min-w-0"><span className="block font-semibold">{TOOLS[id].name}</span><span className="block text-[0.95rem] leading-snug text-ink-soft">{reason}</span></span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        <Button look="quiet" size="sm" className="-ml-3 mt-3 self-start" onClick={clear}>Choose other files</Button>
                    </>
                )}
            </div>
        </div>
    );
};

export default StartSheet;
