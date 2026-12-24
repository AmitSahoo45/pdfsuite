'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import Button from '@/components/ui/button';
import { TOOLS, getToolGroup, toolPath } from '@/constants/tools';
import { isPdf } from '@/lib/accepts';
import { focusWhenLost } from '@/lib/focusWhenLost';
import { count, formatBytes } from '@/lib/format';
import { saveCode, takeSharedFiles } from '@/lib/offline';
import { setHandoff } from '@/lib/handoff';
import { suggestTools, unreadFacts, type Suggestion } from '@/lib/suggestTools';
import { warmHome } from '@/lib/warmUp';
import { whenIdle } from '@/lib/whenIdle';
import { tintWhite } from '@/lib/whiteStock';

/** More files than this are taken along, but not looked at. */
const LOOK_AT = 30;

interface Found {
    files: File[];
    pages: number | null;
    suggestions: Suggestion[] | null;
}

/** Why nothing is offered. A real PDF always gets an offer, so files that end up here only have the name of one. */
const whyNothing = (files: File[]): string => {
    if (!files.every(isPdf)) return 'No tool here opens this kind of file. PDFs, pictures, Word, Excel, PowerPoint and HTML files work.';
    return files.length === 1
        ? 'This does not look like a PDF. Save it as a PDF in the program that made it.'
        : 'These do not look like PDFs. Save them as PDFs in the program that made them.';
};

/** Drop anything here: the files are read on the device and the tools that fit are offered with a reason. */
const StartSheet = () => {
    const router = useRouter();
    const [found, setFound] = useState<Found | null>(null);
    const heading = useRef<HTMLHeadingElement>(null);
    const chooseButton = useRef<HTMLButtonElement>(null);
    const latest = useRef<File[] | null>(null);

    useEffect(() => whenIdle(warmHome), []);
    // Files from an earlier visit must not turn up in a tool while this sheet is empty.
    useEffect(() => setHandoff([]), []);

    const look = async (files: File[]) => {
        if (files.length === 0) return;
        latest.current = files;
        // Whatever way someone gets to a tool from here, the files are there already.
        setHandoff(files);
        setFound({ files, pages: null, suggestions: null });
        // Without a connection this part can be missing. The kind of a file still tells which tools fit.
        const { readFacts } = await import('@/lib/readFacts').catch(() => ({ readFacts: unreadFacts }));
        const facts = [];
        // One after another, so that many large files do not fill the memory.
        for (const file of files.slice(0, LOOK_AT)) facts.push(await readFacts(file));
        saveCode();
        if (latest.current !== files) return;
        setFound({ files, pages: facts.every(({ pages }) => pages !== null) && files.length <= LOOK_AT ? facts.reduce((sum, { pages }) => sum + (pages ?? 0), 0) : null, suggestions: suggestTools(facts) });
    };

    const { getRootProps, getInputProps, isDragActive, open } = useDropzone({ onDrop: (files) => { void look(files); }, noClick: true, noKeyboard: true, useFsAccessApi: false });

    const ready = found?.suggestions != null;
    // The pressed button went away with the empty sheet.
    useEffect(() => { if (ready) focusWhenLost(heading.current); }, [ready]);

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

    const clear = () => {
        latest.current = null;
        setHandoff([]);
        setFound(null);
        // The pressed button goes away with the suggestions.
        requestAnimationFrame(() => chooseButton.current?.focus());
    };

    return (
        <div {...getRootProps()} className="relative mx-3 mb-6 mt-3 outline-none sm:mx-6">
            <span aria-hidden="true" className="absolute inset-0 origin-bottom-left rotate-[5deg] bg-paper-canary motion-safe:animate-[copy-out_0.7s_cubic-bezier(0.2,1.1,0.4,1)_0.15s_backwards]" />
            <span aria-hidden="true" className="absolute inset-0 origin-bottom-left rotate-[2.4deg] bg-paper-pink motion-safe:animate-[copy-out_0.7s_cubic-bezier(0.2,1.1,0.4,1)_0.15s_backwards]" />
            <div className="sheet-fold flex flex-col bg-sheet p-6 text-ink sm:min-h-[25rem] sm:p-8" style={{ ['--fold' as string]: '52px' }}>
                <input {...getInputProps()} aria-label="Choose files" />
                {found === null ? (
                    <div className="flex flex-1 flex-col items-start justify-center gap-4 sm:gap-5">
                        <h2 className="type-title max-w-80 text-2xl max-sm:pr-10 sm:text-3xl">{isDragActive ? 'Let go, and we will take a look' : <>Not sure which tool? <span className="block pointer-coarse:hidden">Drop your files here</span></>}</h2>
                        <p className="max-w-80 text-ink-soft">Your files are read on this device, and you see which tools fit.</p>
                        <Button ref={chooseButton} size="lg" onClick={open}>Choose files</Button>
                    </div>
                ) : (
                    <>
                        <div className="pr-12">
                            <h2 ref={heading} tabIndex={-1} className="type-title truncate text-2xl outline-none">{found.files.length === 1 ? found.files[0].name : `${found.files.length} files`}</h2>
                            <p className="mt-1 text-ink-soft" role="status">
                                {found.pages ? `${count(found.pages, 'page')}, ` : ''}{formatBytes(found.files.reduce((sum, file) => sum + file.size, 0))}{ready ? '' : '. Taking a look'}
                            </p>
                        </div>
                        {found.suggestions?.length === 0 && <p className="mt-6">{whyNothing(found.files)}</p>}
                        <ul className="-mx-3 mt-4 flex-1">
                            {found.suggestions?.map(({ id, reason }) => (
                                <li key={id} data-stock={getToolGroup(id).stock} className={tintWhite(getToolGroup(id).stock)}>
                                    <button type="button" onClick={() => router.push(toolPath(id))} className="glyph-host flex w-full items-center gap-4 rounded-md px-3 py-2 text-left hover:bg-band focus-visible:bg-band">
                                        <ToolGlyph id={id} className="h-10 w-13 shrink-0" />
                                        <span className="min-w-0"><span className="block font-semibold">{TOOLS[id].name}</span><span className="block text-[0.95rem] leading-snug text-ink-soft">{reason}</span></span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {Boolean(found.suggestions?.length) && <p className="mt-3 text-ink-soft">Or pick any tool below. {found.files.length === 1 ? 'Your file comes along if the tool can open it.' : 'Your files come along if the tool can open them.'}</p>}
                        <Button look="quiet" size="sm" className="-ml-3 mt-3 self-start" onClick={clear}>Choose other files</Button>
                    </>
                )}
            </div>
        </div>
    );
};

export default StartSheet;
