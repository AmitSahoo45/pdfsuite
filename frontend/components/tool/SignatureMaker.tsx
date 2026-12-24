'use client';

import { Caveat, Great_Vibes, Sacramento } from 'next/font/google';
import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';

import Button from '@/components/ui/button';
import { ColorField, Segmented, TextField, Toggle } from '@/components/ui/controls';
import { useOneAtATime } from '@/hook/useOneAtATime';
import type { NamedColour } from '@/lib/colours';
import { readPicture } from '@/lib/pickPicture';

const caveat = Caveat({ subsets: ['latin', 'latin-ext', 'cyrillic'], weight: '600', preload: false });
const vibes = Great_Vibes({ subsets: ['latin', 'latin-ext'], weight: '400', preload: false });
const sacramento = Sacramento({ subsets: ['latin', 'latin-ext'], weight: '400', preload: false });

const HANDS = [{ font: vibes, size: 96 }, { font: caveat, size: 96 }, { font: sacramento, size: 104 }];

const INKS: NamedColour[] = ['#0a0a0a', '#1b2f9e', '#7a1022'];

type Stroke = { x: number; y: number; width: number }[];

/** Cuts the empty border away, so the box around a signature is as small as the signature. */
const trimmed = async (canvas: OffscreenCanvas | HTMLCanvasElement): Promise<Blob | null> => {
    const { width, height } = canvas;
    const pen = canvas.getContext('2d') as CanvasRenderingContext2D;
    const { data } = pen.getImageData(0, 0, width, height);
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let y = 0; y < height; y += 1)
        for (let x = 0; x < width; x += 1)
            if (data[(((y * width) + x) * 4) + 3] > 8) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    if (right < 0) return null;
    const cut = new OffscreenCanvas(right - left + 9, bottom - top + 9);
    cut.getContext('2d')!.drawImage(canvas, 4 - left, 4 - top);
    return cut.convertToBlob({ type: 'image/png' });
};

const Pad = ({ ink, onReady }: { ink: string; onReady: (make: (() => Promise<Blob | null>) | null) => void }) => {
    const canvas = useRef<HTMLCanvasElement>(null);
    const strokes = useRef<Stroke[]>([]);
    /** The pointer that draws. Other fingers and the palm of the hand do not. */
    const drawing = useRef<number | null>(null);
    const [empty, setEmpty] = useState(true);

    const draw = () => {
        const node = canvas.current!;
        const pen = node.getContext('2d')!;
        pen.clearRect(0, 0, node.width, node.height);
        pen.strokeStyle = pen.fillStyle = ink;
        pen.lineCap = pen.lineJoin = 'round';
        for (const stroke of strokes.current) {
            if (stroke.length === 1) { pen.beginPath(); pen.arc(stroke[0].x, stroke[0].y, 4, 0, 7); pen.fill(); }
            for (let index = 1; index < stroke.length; index += 1) {
                const [a, b, c] = [stroke[Math.max(0, index - 2)], stroke[index - 1], stroke[index]];
                pen.lineWidth = c.width;
                pen.beginPath();
                pen.moveTo((a.x + b.x) / 2, (a.y + b.y) / 2);
                pen.quadraticCurveTo(b.x, b.y, (b.x + c.x) / 2, (b.y + c.y) / 2);
                pen.stroke();
            }
        }
    };
    // The colour also changes what is already there.
     
    useEffect(draw, [ink]);

    const point = (event: PointerEvent) => {
        const box = canvas.current!.getBoundingClientRect();
        return { x: ((event.clientX - box.left) / box.width) * 1000, y: ((event.clientY - box.top) / box.height) * 400 };
    };
    const onMove = (event: PointerEvent) => {
        if (event.pointerId !== drawing.current) return;
        const stroke = strokes.current.at(-1)!;
        for (const part of event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent]) {
            const next = point(part as unknown as PointerEvent);
            const last = stroke.at(-1)!;
            const speed = Math.hypot(next.x - last.x, next.y - last.y);
            if (speed < 2) continue;
            // A quick stroke is thinner, as with a real pen.
            stroke.push({ ...next, width: (last.width * 0.7) + (Math.max(4, 12 - (speed * 0.16)) * 0.3) });
        }
        draw();
    };
    const onDown = (event: PointerEvent) => {
        if (!event.isPrimary || event.button !== 0) return;
        drawing.current = event.pointerId;
        canvas.current!.setPointerCapture(event.pointerId);
        strokes.current.push([{ ...point(event), width: 8 }]);
        draw();
    };
    const onEnd = (event: PointerEvent) => {
        if (event.pointerId !== drawing.current) return;
        drawing.current = null;
        changed();
    };
    const changed = () => {
        const has = strokes.current.length > 0;
        setEmpty(!has);
        onReady(has ? () => trimmed(canvas.current!) : null);
    };
    return (
        <div>
            <div className="relative rounded-md bg-white outline-2 outline-rule-strong">
                <canvas
                    ref={canvas} width={1000} height={400} aria-label="Draw your signature here" className="block aspect-[5/2] w-full cursor-crosshair touch-none"
                    onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onEnd} onPointerCancel={onEnd}
                />
                {empty && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-[#5a66b0]">Sign here</p>}
            </div>
            <div className="mt-1 flex justify-end gap-1">
                <Button look="quiet" size="sm" disabled={empty} onClick={() => { strokes.current.pop(); draw(); changed(); }}>Undo stroke</Button>
                <Button look="quiet" size="sm" disabled={empty} onClick={() => { strokes.current = []; draw(); changed(); }}>Clear</Button>
            </div>
        </div>
    );
};

/** Draw, type or upload a signature. Gives back a picture with a clear background. */
const SignatureMaker = ({ onDone }: { onDone: (picture: Blob, remember: boolean) => Promise<void> }) => {
    const [way, setWay] = useState<'draw' | 'type' | 'upload'>('draw');
    const [ink, setInk] = useState<string>(INKS[0]);
    const [name, setName] = useState('');
    const [hand, setHand] = useState(0);
    const [remember, setRemember] = useState(false);
    const [drawn, setDrawn] = useState<(() => Promise<Blob | null>) | null>(null);
    const [upload, setUpload] = useState<{ blob: Blob; url: string } | null>(null);
    const [problem, setProblem] = useState('');
    const hands = useId();
    const oneAtATime = useOneAtATime();

    const typed = async () => {
        const { font, size } = HANDS[hand];
        await document.fonts.load(`${size * 2}px ${font.style.fontFamily}`, name);
        const canvas = new OffscreenCanvas(Math.max(400, name.length * size * 1.6), size * 5);
        const pen = canvas.getContext('2d')!;
        pen.font = `${font.style.fontWeight ?? 400} ${size * 2}px ${font.style.fontFamily}`;
        pen.fillStyle = ink;
        pen.fillText(name, size, size * 3);
        return trimmed(canvas);
    };
    const save = () => oneAtATime(async () => {
        const blob = way === 'draw' ? await drawn?.() : way === 'type' ? await typed() : upload?.blob;
        if (blob) await onDone(blob, remember);
    });
    const pick = async (file: File | undefined) => {
        if (!file) return;
        setProblem('');
        try {
            const { bytes, url } = await readPicture(file, { maxEdge: 1200, clearPaper: true });
            setUpload({ blob: new Blob([bytes as BlobPart], { type: 'image/png' }), url });
        } catch {
            setProblem('This picture could not be read. Use a PNG or JPG.');
        }
    };
    const ready = way === 'draw' ? drawn !== null : way === 'type' ? name.trim() !== '' : upload !== null;
    return (
        <div className="space-y-4">
            <Segmented label="New signature" value={way} options={[{ value: 'draw', label: 'Draw' }, { value: 'type', label: 'Type' }, { value: 'upload', label: 'Photo' }]} onChange={setWay} />
            {/* Only hidden, so the drawing is still there after a look at the other ways. */}
            <div hidden={way !== 'draw'}><Pad ink={ink} onReady={(make) => setDrawn(() => make)} /></div>
            {way === 'type' && (
                <>
                    <TextField label="Your name" value={name} onChange={setName} autoComplete="name" />
                    <fieldset>
                        <legend className="mb-1.5 font-semibold">Handwriting</legend>
                        <div className="space-y-1.5">
                            {HANDS.map(({ font }, index) => (
                                <label key={index} className={`${font.className} block cursor-pointer overflow-hidden whitespace-nowrap rounded-md border-2 border-rule bg-white px-3 py-2 text-3xl leading-normal has-[:checked]:border-action has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink`} style={{ color: ink }}>
                                    <input type="radio" name={hands} className="sr-only" checked={hand === index} onChange={() => setHand(index)} aria-label={`${name || 'Your name'}, style ${index + 1}`} />
                                    {name || 'Your name'}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                </>
            )}
            {way === 'upload' && (
                <>
                    <p className="text-[0.95rem] text-ink-soft">Sign on white paper and take a photo. The paper becomes clear.</p>
                    <input type="file" aria-label="Photo of your signature" accept="image/*" onChange={(event) => void pick(event.target.files?.[0])} className="block w-full file:mr-3 file:min-h-10 file:rounded-md file:border-0 file:bg-action file:px-4 file:font-semibold file:text-on-action" />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {upload && <img src={upload.url} alt="Your signature" className="max-h-32 rounded-md bg-white p-2" />}
                    {problem && <p role="alert" className="text-danger">{problem}</p>}
                </>
            )}
            {way !== 'upload' && <ColorField label="Ink" value={ink} presets={INKS} onChange={setInk} />}
            <Toggle label="Remember on this device" hint="Kept in this browser only. Leave off on a shared computer." checked={remember} onChange={setRemember} />
            <Button className="w-full" look="secondary" disabled={!ready} onClick={save}>Place on the page</Button>
        </div>
    );
};

export default SignatureMaker;
