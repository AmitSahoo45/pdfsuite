'use client';

import { Camera } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';

import Button from '@/components/ui/button';
import { Segmented, TextField } from '@/components/ui/controls';
import { TOOLS } from '@/constants/tools';
import { FULL_FRAME, clean, straighten, type Corners, type Pixels } from '@/lib/scan';
import { cn } from '@/lib/utils';
import * as o from '@/service/operations/options';
import type { PanelProps, StageProps, ToolFile, ToolUi } from '@/types/workspace';

import FileGrid from '../FileGrid';
import { useWidth } from '../PageBoard';
import ToolWorkspace from '../ToolWorkspace';

interface Options extends Omit<o.ScanOptions, 'corners'> {
    /** By file id and turn, so a turned photo is looked at again. */
    corners: Record<string, Corners>;
}

const keyOf = (file: ToolFile) => `${file.id}:${file.rotation}`;

/** Takes photos with the camera of a laptop or phone, one page after the other. */
const CameraView = ({ onPhoto, onClose }: { onPhoto: (file: File) => void; onClose: () => void }) => {
    const video = useRef<HTMLVideoElement>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    const [problem, setProblem] = useState('');
    const [taken, setTaken] = useState(0);

    useEffect(() => {
        let gone = false;
        let stream: MediaStream | null = null;
        dialog.current?.showModal();
        (async () => {
            try {
                stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
                if (gone) stream.getTracks().forEach((track) => track.stop());
                else if (video.current) video.current.srcObject = stream;
            } catch (error) {
                setProblem(error instanceof Error && error.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in the address bar of your browser, then try again.' : 'No camera was found. Choose photos instead.');
            }
        })();
        return () => { gone = true; stream?.getTracks().forEach((track) => track.stop()); };
    }, []);

    const shoot = async () => {
        const source = video.current;
        if (!source?.videoWidth) return;
        const canvas = new OffscreenCanvas(source.videoWidth, source.videoHeight);
        canvas.getContext('2d')!.drawImage(source, 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.94 });
        setTaken(taken + 1);
        onPhoto(new File([blob], `Page ${new Date().toLocaleTimeString().replace(/[^\d]+/g, '-').replace(/-$/, '')}-${taken + 1}.jpg`, { type: 'image/jpeg' }));
    };
    return (
        <dialog ref={dialog} onClose={onClose} className="m-auto w-[min(60rem,calc(100vw-1.5rem))] bg-sheet p-4 text-ink backdrop:bg-[#060c3b]/80">
            {problem ? <p role="alert" className="py-10 text-center text-lg">{problem}</p> : (
                <video ref={video} autoPlay playsInline muted aria-label="Camera" className="max-h-[70dvh] w-full bg-black object-contain" />
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
                {!problem && <Button size="lg" onClick={shoot}><Camera className="size-5" aria-hidden="true" />Take photo</Button>}
                <p aria-live="polite" className="mr-auto">{taken > 0 && `${taken} taken`}</p>
                <Button look="secondary" size="lg" onClick={() => dialog.current?.close()}>{taken > 0 ? 'Done' : 'Close'}</Button>
            </div>
        </dialog>
    );
};

const CameraButton = ({ add, className }: { add: (files: File[]) => void; className?: string }) => {
    const [on, setOn] = useState(false);
    return (
        <>
            <Button look="secondary" className={className} onClick={() => setOn(true)}><Camera className="size-5" aria-hidden="true" />Use the camera</Button>
            {on && <CameraView onPhoto={(file) => add([file])} onClose={() => setOn(false)} />}
        </>
    );
};

const paint = (canvas: HTMLCanvasElement | null, { data, width, height }: Pixels) => {
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const pen = canvas.getContext('2d')!;
    const image = pen.createImageData(width, height);
    image.data.set(data);
    pen.putImageData(image, 0, 0);
};

const NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];

/** The photo with four corners to drag, and the page that comes out of it. */
const CornerEditor = ({ file, corners, filter, onCorners }: { file: ToolFile; corners: Corners | undefined; filter: o.ScanOptions['filter']; onCorners: (corners: Corners) => void }) => {
    const { ref: room, width } = useWidth<HTMLDivElement>();
    const photo = useRef<HTMLCanvasElement>(null);
    const result = useRef<HTMLCanvasElement>(null);
    const dragging = useRef<number | null>(null);
    const [pixels, setPixels] = useState<Pixels | null>(null);

    useEffect(() => {
        let gone = false;
        setPixels(null);
        (async () => {
            const { pixelsOf } = await import('@/service/operations/scan-to-pdf');
            const read = async (source: Blob) => pixelsOf(new Uint8Array(await source.arrayBuffer()), source.type, 1100, file.rotation);
            // The browser cannot open every HEIC or TIFF photo; the small picture on the card is always there.
            const found = await read(file.blob).catch(async (error) => { if (!file.preview) throw error; return read(await (await fetch(file.preview)).blob()); });
            if (!gone) setPixels(found);
        })().catch(() => { /* the run reports photos that cannot be read */ });
        return () => { gone = true; };
    }, [file.blob, file.preview, file.rotation]);

    useEffect(() => { if (pixels) paint(photo.current, pixels); }, [pixels, width]);
    useEffect(() => {
        if (!pixels || !corners) return;
        const timer = setTimeout(() => paint(result.current, clean(straighten(pixels, corners, 1100), filter)), 60);
        return () => clearTimeout(timer);
    }, [corners, filter, pixels]);

    const move = (index: number, x: number, y: number) => onCorners((corners ?? FULL_FRAME).map((corner, at) => (at === index ? { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) } : corner)) as Corners);
    const onMove = (event: PointerEvent<HTMLDivElement>) => {
        if (dragging.current === null) return;
        const box = event.currentTarget.getBoundingClientRect();
        move(dragging.current, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
    };
    const ratio = pixels ? pixels.width / pixels.height : 3 / 4;
    const tall = 560;
    const wide = Math.min(width, tall * ratio);
    return (
        <div className="grid gap-5 xl:grid-cols-2">
            <figure>
                <div ref={room} className="flex justify-center bg-sheet p-3">
                    <div
                        className="relative touch-none select-none" style={{ width: Math.max(80, wide - 24), aspectRatio: ratio }}
                        onPointerMove={onMove} onPointerUp={() => { dragging.current = null; }} onPointerCancel={() => { dragging.current = null; }}
                    >
                        <canvas ref={photo} className="size-full" role="img" aria-label={`Photo ${file.name}`} />
                        {corners && (
                            <>
                                <svg aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
                                    <path fillRule="evenodd" fill="rgb(0 20 137 / 0.45)" d={`M0 0H1V1H0Z M${corners.map(({ x, y }) => `${x} ${y}`).join('L')}Z`} />
                                    <path fill="none" stroke="#1f49ff" strokeWidth={2.5} vectorEffect="non-scaling-stroke" d={`M${corners.map(({ x, y }) => `${x} ${y}`).join('L')}Z`} />
                                </svg>
                                {corners.map(({ x, y }, index) => (
                                    <button
                                        key={index} type="button" aria-label={`${NAMES[index]} corner. Arrow keys move it.`}
                                        className="absolute size-9 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-4 border-[#1f49ff] bg-white/70 active:cursor-grabbing" style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
                                        onPointerDown={(event) => { dragging.current = index; event.currentTarget.parentElement!.setPointerCapture(event.pointerId); }}
                                        onKeyDown={(event) => {
                                            const [dx, dy] = { ArrowLeft: [-0.005, 0], ArrowRight: [0.005, 0], ArrowUp: [0, -0.005], ArrowDown: [0, 0.005] }[event.key] ?? [0, 0];
                                            if (dx || dy) { event.preventDefault(); move(index, x + dx, y + dy); }
                                        }}
                                    />
                                ))}
                            </>
                        )}
                    </div>
                </div>
                <figcaption className="mt-2 flex items-center justify-between gap-2 text-on-band">Drag the dots to the corners of the page.<Button look="quiet" size="sm" className="text-on-band" onClick={() => onCorners(FULL_FRAME)}>Use the whole photo</Button></figcaption>
            </figure>
            <figure>
                <div className="flex justify-center bg-sheet p-3"><canvas ref={result} role="img" aria-label="The page as it will be saved" className="h-[min(33.5rem,120vw)] max-w-full object-contain" /></div>
                <figcaption className="mt-2 text-on-band">The page as it will be saved</figcaption>
            </figure>
        </div>
    );
};

const Stage = ({ files, options, onChange, actions }: StageProps<Options>) => {
    const [chosen, setChosen] = useState<string | null>(null);
    const file = files.find(({ id }) => id === chosen) ?? files[0];
    const busy = useRef(new Set<string>());
    const latest = useRef(options.corners);
    latest.current = options.corners;

    const save = useCallback((key: string, corners: Corners) => {
        latest.current = { ...latest.current, [key]: corners };
        onChange({ corners: latest.current });
    }, [onChange]);

    useEffect(() => {
        for (const entry of files) {
            const key = keyOf(entry);
            if (entry.status !== 'ready' || latest.current[key] || busy.current.has(key)) continue;
            busy.current.add(key);
            (async () => {
                const { detectCorners } = await import('@/service/operations/scan-to-pdf');
                const source = entry.preview ? await (await fetch(entry.preview)).blob() : entry.blob;
                save(key, await detectCorners(source, entry.rotation));
            })().catch(() => save(key, FULL_FRAME)).finally(() => busy.current.delete(key));
        }
    }, [files, save]);

    return (
        <div className="space-y-6">
            {file.status === 'ready' && <CornerEditor key={keyOf(file)} file={file} corners={options.corners[keyOf(file)]} filter={options.filter} onCorners={(corners) => save(keyOf(file), corners)} />}
            {files.length > 1 && (
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Photo to adjust">
                    {files.map((entry, index) => <button key={entry.id} type="button" aria-pressed={entry.id === file.id} onClick={() => setChosen(entry.id)} className={cn('min-h-10 min-w-10 rounded-md bg-sheet px-3 text-ink aria-pressed:bg-action aria-pressed:text-on-action')}>{index + 1}</button>)}
                </div>
            )}
            <FileGrid files={files} actions={actions} canSort canRotate canAdd />
            <CameraButton add={actions.add} />
        </div>
    );
};

const Panel = ({ options, onChange }: PanelProps<Options>) => (
    <>
        <Segmented label="Look" value={options.filter} options={[{ value: 'color', label: 'Clean colour' }, { value: 'bw', label: 'Black and white' }, { value: 'gray', label: 'Grey' }, { value: 'original', label: 'As it is' }]} onChange={(filter) => onChange({ filter })} />
        <Segmented label="Page size" value={options.pageSize} options={[{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }, { value: 'fit', label: 'As the photo' }]} onChange={(pageSize) => onChange({ pageSize })} />
        <TextField label="Name of the PDF" value={options.filename} onChange={(filename) => onChange({ filename })} />
        <p className="text-[0.95rem] text-ink-soft">Run OCR PDF on the result to be able to search and copy its text.</p>
    </>
);

const ui: ToolUi<Options> = {
    defaults: { ...o.DEFAULT_SCAN_OPTIONS, corners: {} },
    action: (files) => (files.length > 1 ? `Make a PDF of ${files.length} pages` : 'Make a PDF'),
    canSort: true,
    problem: (files, { corners }) => (files.every((file) => corners[keyOf(file)]) ? null : 'Looking for the pages in the photos.'),
    prepare: (options, files): o.ScanOptions => ({ ...options, corners: Object.fromEntries(files.map((file, index) => [index, options.corners[keyOf(file)] ?? FULL_FRAME])) }),
    Start: CameraButton, Stage, Panel,
};

const Scan = () => <ToolWorkspace tool={TOOLS['scan-to-pdf']} ui={ui} />;

export default Scan;
