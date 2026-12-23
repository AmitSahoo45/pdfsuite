'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/** Fractions of the page, from its top left corner. */
export interface Box {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

type Frame = Omit<Box, 'id'>;

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
type Handle = (typeof HANDLES)[number];

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));

const resized = (box: Frame, handle: Handle, dx: number, dy: number, least: number): Frame => {
    let [left, top, right, bottom] = [box.x, box.y, box.x + box.width, box.y + box.height];
    if (handle.includes('w')) left = clamp(left + dx, 0, right - least);
    if (handle.includes('e')) right = clamp(right + dx, left + least, 1);
    if (handle.includes('n')) top = clamp(top + dy, 0, bottom - least);
    if (handle.includes('s')) bottom = clamp(bottom + dy, top + least, 1);
    return { x: left, y: top, width: right - left, height: bottom - top };
};

const moved = (box: Frame, dx: number, dy: number): Frame => ({ ...box, x: clamp(box.x + dx, 0, 1 - box.width), y: clamp(box.y + dy, 0, 1 - box.height) });

interface BoxLayerProps<B extends Box> {
    boxes: B[];
    selected: string | null;
    onSelect: (id: string | null) => void;
    onChange: (id: string, frame: Frame) => void;
    /** A box was drawn on an empty place. A plain click gives a box without a size. */
    onDraw?: (frame: Frame) => void;
    onRemove?: (id: string) => void;
    label: (box: B) => string;
    boxClass?: string | ((box: B) => string);
    least?: number;
    children?: (box: B) => ReactNode;
}

type Drag = { kind: 'draw'; x: number; y: number } | { kind: 'move' | Handle; id: string; x: number; y: number; from: Frame };

/** Boxes on a page that can be drawn, moved and resized with a mouse, a finger or the keyboard. */
const BoxLayer = <B extends Box>({ boxes, selected, onSelect, onChange, onDraw, onRemove, label, boxClass, least = 0.01, children }: BoxLayerProps<B>) => {
    const layer = useRef<HTMLDivElement>(null);
    const drag = useRef<Drag | null>(null);
    const [draft, setDraft] = useState<Frame | null>(null);

    const at = (event: PointerEvent) => {
        const box = layer.current!.getBoundingClientRect();
        return { x: clamp((event.clientX - box.left) / box.width), y: clamp((event.clientY - box.top) / box.height) };
    };

    const onPointerDown = (event: PointerEvent) => {
        if (event.button !== 0) return;
        const target = event.target as HTMLElement;
        const id = target.closest<HTMLElement>('[data-box]')?.dataset.box;
        const point = at(event);
        const box = boxes.find((entry) => entry.id === id);
        if (box) {
            drag.current = { kind: (target.dataset.handle as Handle | undefined) ?? 'move', id: box.id, ...point, from: box };
            onSelect(box.id);
        } else {
            onSelect(null);
            if (!onDraw) return;
            drag.current = { kind: 'draw', ...point };
        }
        layer.current!.setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event: PointerEvent) => {
        const now = drag.current;
        if (!now) return;
        const { x, y } = at(event);
        if (now.kind === 'draw') setDraft({ x: Math.min(x, now.x), y: Math.min(y, now.y), width: Math.abs(x - now.x), height: Math.abs(y - now.y) });
        else onChange(now.id, now.kind === 'move' ? moved(now.from, x - now.x, y - now.y) : resized(now.from, now.kind, x - now.x, y - now.y, least));
    };

    const finish = (event: PointerEvent) => {
        const now = drag.current;
        drag.current = null;
        setDraft(null);
        if (now?.kind !== 'draw' || event.type === 'pointercancel') return;
        const { x, y } = at(event);
        const frame = { x: Math.min(x, now.x), y: Math.min(y, now.y), width: Math.abs(x - now.x), height: Math.abs(y - now.y) };
        onDraw?.(frame.width < 0.006 && frame.height < 0.006 ? { x: now.x, y: now.y, width: 0, height: 0 } : frame);
    };

    const onKeyDown = (event: KeyboardEvent, box: B) => {
        if (event.target !== event.currentTarget) return;
        const step = event.ctrlKey ? 0.001 : 0.01;
        const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key] ?? [0, 0];
        if (dx || dy) {
            event.preventDefault();
            onChange(box.id, event.shiftKey ? resized(box, 'se', dx, dy, least) : moved(box, dx, dy));
        } else if (onRemove && (event.key === 'Delete' || event.key === 'Backspace')) {
            event.preventDefault();
            onRemove(box.id);
        }
    };

    const place = (frame: Frame) => ({ left: `${frame.x * 100}%`, top: `${frame.y * 100}%`, width: `${frame.width * 100}%`, height: `${frame.height * 100}%` });
    return (
        <div
            ref={layer} className={cn('absolute inset-0 select-none overflow-hidden', onDraw ? 'cursor-crosshair touch-none' : 'touch-pan-y')}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={finish} onPointerCancel={finish}
        >
            {boxes.map((box) => {
                const on = box.id === selected;
                return (
                    <div
                        key={box.id} data-box={box.id} role="group" tabIndex={0} aria-label={`${label(box)}. Arrow keys move it, Shift and arrow keys change its size${onRemove ? ', Delete removes it' : ''}.`}
                        onFocus={() => onSelect(box.id)} onKeyDown={(event) => onKeyDown(event, box)}
                        className={cn('absolute cursor-move touch-none outline-2 outline-offset-0', on ? 'z-10 outline-[#1f49ff]' : 'outline-transparent', typeof boxClass === 'function' ? boxClass(box) : boxClass)}
                        style={place(box)}
                    >
                        {children?.(box)}
                        {on && HANDLES.map((handle) => (
                            <span
                                key={handle} data-handle={handle} style={{ cursor: `${handle}-resize`, left: handle.includes('w') ? 0 : handle.includes('e') ? '100%' : '50%', top: handle.includes('n') ? 0 : handle.includes('s') ? '100%' : '50%' }}
                                className="absolute flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center before:pointer-events-none before:size-3 before:border-2 before:border-[#1f49ff] before:bg-white"
                            />
                        ))}
                    </div>
                );
            })}
            {draft && <div className="pointer-events-none absolute border-2 border-dashed border-[#1f49ff] bg-[#1f49ff]/10" style={place(draft)} />}
        </div>
    );
};

export default BoxLayer;
