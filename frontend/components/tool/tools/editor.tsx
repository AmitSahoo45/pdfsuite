'use client';

import { ArrowUpRight, Circle, Eraser, Highlighter, Image as ImageIcon, Minus, MousePointer2, PenLine, Redo2, Square, TextCursorInput, Type, Undo2, type LucideIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';

import { overlayInMiddle } from '@/components/edit/drawOverlay';
import EditCanvas from '@/components/edit/EditCanvas';
import { letGo, placeItem, showPanel } from '@/components/edit/focus';
import Button from '@/components/ui/button';
import { ColorField, Segmented, Slider, Toggle } from '@/components/ui/controls';
import { usePageSizes, usePdfDocument } from '@/hook/usePdfDocument';
import { announce } from '@/lib/announce';
import { overlayHelp, overlayName, withWidth } from '@/lib/editOverlayUtils';
import { measureUiText } from '@/lib/editTextWrap';
import type { PdfjsDocument } from '@/lib/pdfjs';
import { readPicture } from '@/lib/pickPicture';
import { loadReader, loadTextLines } from '@/lib/reader';
import { isSmallScreen } from '@/lib/smallScreen';
import { cn, uuid } from '@/lib/utils';
import type { EditTool, OverlayObject, PageLayout } from '@/types/editOverlay';
import type { TextLine } from '@/types/pdfLayout';
import type { PanelProps, StageProps } from '@/types/workspace';

import FileGrid from '../FileGrid';
import { PageSwitch, ZoomButtons, useWidth } from '../PageBoard';
import PageCanvas from '../PageCanvas';
import * as edit from './editorState';
import type { EditorState } from './editorState';

type ToolChoice = { id: EditorState['tool']; label: string; icon: LucideIcon };

const EDIT_TOOLS: ToolChoice[] = [
    { id: 'select', label: 'Select and move', icon: MousePointer2 },
    { id: 'change', label: 'Change text', icon: TextCursorInput },
    { id: 'text', label: 'Add text', icon: Type },
    { id: 'image', label: 'Add picture', icon: ImageIcon },
    { id: 'ink', label: 'Draw', icon: PenLine },
    { id: 'highlight', label: 'Highlight', icon: Highlighter },
    { id: 'whiteout', label: 'White out', icon: Eraser },
    { id: 'rect', label: 'Rectangle', icon: Square },
    { id: 'ellipse', label: 'Ellipse', icon: Circle },
    { id: 'line', label: 'Line', icon: Minus },
    { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
];

/** What most people come for. These show their name where space is short, and come first on a phone. */
const MAIN_TOOLS: ToolChoice['id'][] = ['change', 'text', 'image'];

const SIGN_TOOLS: ToolChoice[] = EDIT_TOOLS.filter(({ id }) => ['select', 'text', 'ink', 'image'].includes(id));

/** Half a tool stands at the end of the row on a phone, so people see that there are more. The few of Sign PDF all fit. */
const TOOL_WIDTHS = {
    edit: 'max-sm:w-[calc((100cqw-0.75rem)/3.5)] max-sm:shrink-0 max-sm:@sm:w-[calc((100cqw-1.25rem)/5.5)]',
    sign: 'max-sm:flex-1',
};

/** Below this size text is hard to read, and iPhones zoom the whole page when it is typed. */
const READABLE = 16;

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** A slider or a tick box uses the arrow keys, but has no Undo of its own. */
const hasNoUndo = (target: EventTarget | null) => target instanceof HTMLInputElement && /^(range|checkbox|radio|color)$/.test(target.type);

/** A few pages count in a unit of their own. Lines are read in points, but edits are saved in that unit. */
const inPageUnits = (line: TextLine, unit: number): TextLine => ({
    ...line, left: line.left / unit, right: line.right / unit, top: line.top / unit, bottom: line.bottom / unit, baseline: line.baseline / unit, size: line.size / unit,
    runs: line.runs.map((run) => ({ ...run, left: run.left / unit, right: run.right / unit })),
});

/** Lines of the page that can be replaced. They are read only when someone asks for them. */
const useTextLines = (doc: PdfjsDocument | null, page: number, on: boolean): TextLine[] | null => {
    const [found, setFound] = useState<{ key: string; lines: TextLine[] } | null>(null);
    const key = String(page);
    useEffect(() => {
        if (!on || !doc) return;
        let gone = false;
        (async () => {
            const { readPage } = await loadTextLines();
            const source = await doc.getPage(page + 1);
            const { lines } = await readPage(source, page);
            if (!gone) setFound({ key: String(page), lines: lines.map((line) => inPageUnits(line, source.userUnit)) });
        })().catch(() => { if (!gone) setFound({ key: String(page), lines: [] }); });
        return () => { gone = true; };
    }, [doc, on, page]);
    return found?.key === key ? found.lines : null;
};

const joinLine = (line: TextLine): string => line.runs.reduce((text, run, index) => {
    const before = line.runs[index - 1];
    const gap = before ? run.left - before.right : 0;
    return `${text}${before && gap > line.size * 0.12 && !/\s$/.test(text) && !/^\s/.test(run.text) ? ' ' : ''}${run.text}`;
}, '').replace(/\s+/g, ' ').trim();

/** All pages at the side. Kept as it is while something moves on the page, because a long document has hundreds. */
const PageStrip = memo(function PageStrip({ doc, pages, current, changed, onPage }: { doc: PdfjsDocument | null; pages: number; current: number; /** Numbers of the changed pages, with a comma after each. */ changed: string; onPage: (page: number) => void }) {
    const marked = new Set(changed.split(','));
    return (
        <ol className="hidden max-h-[calc(100dvh-13rem)] space-y-2 overflow-y-auto pr-1 lg:block" aria-label="Pages">
            {Array.from({ length: pages }, (_, index) => {
                const on = marked.has(String(index));
                return (
                    <li key={index}>
                        <button type="button" onClick={() => onPage(index)} aria-current={index === current} aria-label={`Page ${index + 1}${on ? ', changed' : ''}`} className="relative block w-full bg-sheet p-1 aria-[current=true]:bg-action">
                            <PageCanvas doc={doc} index={index} width={88} className="mx-auto w-full" />
                            <span className="absolute bottom-1.5 left-1.5 rounded-sm bg-[#001489] px-1.5 text-[0.85rem] font-semibold text-white">{index + 1}{on && ', edited'}</span>
                        </button>
                    </li>
                );
            })}
        </ol>
    );
});

const removeItem = (state: EditorState, id: string, onChange: (values: Partial<EditorState>) => void) => {
    const gone = state.overlays.find((overlay) => overlay.id === id);
    letGo(() => onChange(edit.remove(state, id)));
    if (gone) announce(`${overlayName(gone)} deleted.`);
};

export const editorStage = (mode: 'edit' | 'sign') => {
    const tools = mode === 'edit' ? EDIT_TOOLS : SIGN_TOOLS;

    const Stage = ({ files, options, onChange, actions }: StageProps<EditorState>) => {
        const [file] = files;
        const ready = file.status === 'ready';
        const { doc, failed } = usePdfDocument(ready ? file.blob : null);
        const sizes = usePageSizes(doc, true);
        const size = sizes[options.page];
        const { ref: room, node: board, width } = useWidth<HTMLDivElement>();
        const [zoom, setZoom] = useState<number | null>(null);
        const [editingId, setEditingId] = useState<string | null>(null);
        const picture = useRef<HTMLInputElement>(null);
        const lines = useTextLines(doc, options.page, options.tool === 'change');

        // Several changes can come from one pointer event; each has to see the one before it.
        const state = useRef(options);
        state.current = options;
        const patch = useCallback((values: Partial<EditorState>) => {
            state.current = { ...state.current, ...values };
            onChange(values);
        }, [onChange]);

        /** As it was before the drag that goes on now. */
        const before = useRef(options);
        /** All that is typed while a text box is open is one step for Undo. */
        const typed = useRef(false);
        useEffect(() => { typed.current = false; }, [editingId]);

        const pages = doc?.numPages ?? 1;
        useEffect(() => { if (sizes.length > 0 && sizes !== state.current.sizes) patch({ sizes }); }, [patch, sizes]);

        useEffect(() => {
            const onKeyDown = (event: KeyboardEvent) => {
                const command = event.ctrlKey || event.metaKey;
                const key = event.key.toLowerCase();
                if (isTyping(event.target) && !(command && /^[zy]$/.test(key) && hasNoUndo(event.target))) return;
                const { selectedId } = state.current;
                const step = event.shiftKey ? 10 : 1;
                const by = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key];
                if (command && key === 'z') letGo(() => patch(event.shiftKey ? edit.redo(state.current) : edit.undo(state.current)));
                else if (command && key === 'y') letGo(() => patch(edit.redo(state.current)));
                else if (command && key === 'd' && selectedId) {
                    const copied = edit.duplicate(state.current, selectedId);
                    placeItem(copied.selectedId, () => patch(copied));
                } else if ((key === 'delete' || key === 'backspace') && selectedId) removeItem(state.current, selectedId, patch);
                else if (key === 'escape') letGo(() => patch({ selectedId: null, tool: 'select' }));
                else if (by && selectedId) patch((event.altKey ? edit.resize : edit.nudge)(state.current, selectedId, by[0], by[1]));
                else return;
                event.preventDefault();
            };
            window.addEventListener('keydown', onKeyDown);
            return () => window.removeEventListener('keydown', onKeyDown);
        }, [patch]);

        const renderPage = useCallback(async (index: number, canvas: HTMLCanvasElement, scale: number, signal?: AbortSignal) => {
            if (!doc) return;
            const { renderPdfjsPage } = await loadReader();
            const page = await doc.getPage(index + 1);
            const drawing = await renderPdfjsPage(page, { scale: (scale * Math.min(2, window.devicePixelRatio || 1)) / page.userUnit });
            if (signal?.aborted) return;
            canvas.width = drawing.canvas.width;
            canvas.height = drawing.canvas.height;
            canvas.getContext('2d', { willReadFrequently: true })?.drawImage(drawing.canvas, 0, 0);
            drawing.canvas.width = 0;
        }, [doc]);

        const layout = useMemo<PageLayout | null>(() => (size ? { pageIndex: options.page, width: size.width, height: size.height, rotation: 0, viewBox: [0, 0, size.width, size.height], userUnit: 1 } : null), [options.page, size]);

        const goTo = useCallback((page: number) => { patch({ page, selectedId: null }); setEditingId(null); }, [patch]);
        const changed = useMemo(() => [...new Set([...options.overlays.map(({ pageIndex }) => pageIndex), ...options.removed.map(({ page }) => page)])].sort((a, b) => a - b).join(','), [options.overlays, options.removed]);

        if (!ready) return <FileGrid files={files} actions={actions} canAdd={false} />;
        if (failed) return <p role="alert" className="text-on-band">The pages of this file could not be shown. Try Repair PDF.</p>;

        const strip = pages > 1;
        const fit = size ? Math.max(0.2, Math.min(2, width / size.width)) : 1;
        const scale = zoom ?? fit;
        const own = options.overlays.filter((overlay) => overlay.pageIndex === options.page);
        const setOwn = (list: OverlayObject[]) => patch({ overlays: [...state.current.overlays.filter((overlay) => overlay.pageIndex !== options.page), ...list] });

        const pick = (tool: EditorState['tool'], byKeyboard: boolean) => {
            setEditingId(null);
            if (tool === 'image') { picture.current?.click(); return; }
            // Keys cannot draw a box, so they get one that is ready and can be moved.
            const ready = byKeyboard && size && tool !== 'change' ? overlayInMiddle(tool, options.page, size, edit.stagger(state.current)) : null;
            if (!ready) { patch({ tool, selectedId: null }); return; }
            placeItem(ready.id, () => {
                patch(edit.add(state.current, [ready]));
                if (tool === 'text') setEditingId(ready.id);
            });
        };
        const addPicture = async (chosen: File | undefined) => {
            if (!chosen) return;
            try {
                const read = await readPicture(chosen);
                const added = edit.addPicture(state.current, read);
                placeItem(added.selectedId, () => patch(added));
            } catch {
                toast.error('This picture could not be read. Use a PNG or JPG.');
            }
        };

        const replaceLine = (line: TextLine) => {
            const text = joinLine(line);
            const [first] = line.runs;
            const lineWidth = line.right - line.left;
            const { bold, color } = first.style;
            const fontSize = Math.round(line.size * Math.min(1.12, Math.max(0.8, lineWidth / Math.max(1, measureUiText(text, line.size, bold)))) * 10) / 10;
            const canvas = board?.querySelector('canvas');
            const ratio = canvas ? canvas.width / size!.width : 1;
            const [red, green, blue] = canvas?.getContext('2d')?.getImageData(Math.max(0, Math.round((line.left - 2) * ratio)), Math.max(0, Math.round((line.top + 1) * ratio)), 1, 1).data ?? [255, 255, 255];
            // The new text may run on until the next text on the same height, or the edge of the page.
            const next = Math.min(size!.width - 12, ...(lines ?? []).filter((other) => other.left >= line.right && other.top < line.bottom && other.bottom > line.top).map((other) => other.left - 4));
            // The letters of the line above can reach down to this one, and they stay.
            const height = line.bottom - line.top;
            const above = Math.max(...(lines ?? []).filter((other) => other.top < line.top && other.left < line.right && other.right > line.left).map((other) => other.bottom));
            const coverTop = Math.max(line.top - (height * 0.12), Math.min(line.top, above));
            const id = uuid();
            placeItem(id, () => {
                patch(edit.add(state.current, [{
                    id, kind: 'text', pageIndex: options.page, x: line.left, y: line.baseline - fontSize, width: Math.max((lineWidth * 1.03) + 2, next - line.left), height: fontSize * 1.35, rotation: 0, opacity: 1, content: text, fontSize, color, bold, align: 'left',
                }], { removed: [...state.current.removed, { page: options.page, x: line.left, y: line.top, width: lineWidth, height, paper: `rgb(${red} ${green} ${blue})`, coverTop }] }));
                if (isSmallScreen() && fontSize * scale < READABLE) setZoom(Math.min(4, Math.ceil((READABLE / fontSize) * 100) / 100));
                setEditingId(id);
            });
        };
        const gone = options.removed.filter((line) => line.page === options.page);
        const isGone = (line: TextLine) => gone.some((entry) => Math.abs(entry.x - line.left) < 0.5 && Math.abs(entry.y - line.top) < 0.5);
        const place = (x: number, y: number, w: number, h: number) => ({ left: x * scale, top: y * scale, width: w * scale, height: h * scale });

        return (
            <div>
                {mode === 'sign' && <Button className="mb-3 w-full lg:hidden" onClick={() => { setEditingId(null); showPanel(() => patch({ selectedId: null })); }}>Add signature</Button>}
                <div role="toolbar" aria-label="Tools" className="mb-3 flex items-center gap-1 bg-sheet p-1.5 text-ink sm:flex-wrap">
                    {/* The padding leaves room for the focus ring, which the scrolling row would cut off. */}
                    <div className="@container flex min-w-0 flex-1 gap-1 overflow-x-auto overscroll-x-contain max-sm:-my-1.5 max-sm:-ml-1.5 max-sm:p-1.5 sm:contents">
                        {tools.map(({ id, label, icon: Icon }) => {
                            const main = MAIN_TOOLS.includes(id);
                            return (
                                <button
                                    key={id} type="button" onClick={(event) => pick(id, event.detail === 0)} aria-pressed={options.tool === id} title={label}
                                    className={cn('flex min-h-10 items-center gap-2 rounded-md px-2.5 hover:bg-rule/60 aria-pressed:bg-action aria-pressed:text-on-action max-sm:min-w-12 max-sm:flex-col max-sm:gap-1 max-sm:px-0.5 max-sm:py-1.5', TOOL_WIDTHS[mode], !main && 'max-sm:order-1')}
                                >
                                    <Icon className="size-5 shrink-0" aria-hidden="true" /><span className={cn('max-sm:text-center max-sm:text-xs max-sm:leading-tight', mode === 'edit' && !main && 'sm:sr-only')}>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                    <span className="ml-auto flex shrink-0 items-center">
                        <Button look="quiet" size="sm" className="px-2.5" aria-label="Undo" title="Undo (Ctrl Z)" disabled={options.past.length === 0} onClick={() => patch(edit.undo(state.current))}><Undo2 className="size-5" aria-hidden="true" /></Button>
                        <Button look="quiet" size="sm" className="px-2.5" aria-label="Redo" title="Redo (Ctrl Y)" disabled={options.future.length === 0} onClick={() => patch(edit.redo(state.current))}><Redo2 className="size-5" aria-hidden="true" /></Button>
                    </span>
                    <input ref={picture} type="file" accept="image/*" className="hidden" onChange={(event) => { void addPicture(event.target.files?.[0]); event.target.value = ''; }} />
                </div>
                <PageSwitch page={options.page} total={pages} onPage={goTo}><ZoomButtons zoom={scale} onZoom={setZoom} /></PageSwitch>
                {options.tool === 'change' && <p className="mb-3 text-on-band">{lines === null ? 'Reading the text' : lines.length === 0 ? 'This page has no text that can be changed. OCR PDF can read scans.' : 'Click the line you want to change.'}</p>}
                <div className={cn('grid gap-3', strip && 'lg:grid-cols-[6.5rem_minmax(0,1fr)]')}>
                    {strip && <PageStrip doc={doc} pages={pages} current={options.page} changed={changed} onPage={goTo} />}
                    <div ref={room} className="min-w-0">
                        <EditCanvas
                            layout={layout} overlays={own} imageUrls={options.urls} tool={options.tool === 'change' ? 'select' : options.tool as EditTool} zoom={scale} selectedId={options.selectedId} editingTextId={editingId}
                            onSelect={(selectedId) => patch({ selectedId })} onEditingText={setEditingId}
                            onLiveUpdate={(id, overlay) => patch({ overlays: state.current.overlays.map((entry) => (entry.id === id ? overlay : entry)) })}
                            onWrite={(id, content) => { patch(edit.write(state.current, id, content, !typed.current)); typed.current = true; }}
                            onCaptureHistory={() => { before.current = state.current; patch(edit.keep(state.current)); }} onTakeBack={() => patch(edit.takeBack(state.current, before.current))} setOverlays={setOwn}
                            renderPage={renderPage} onFinish={() => { if (!['ink', 'highlight', 'whiteout'].includes(state.current.tool)) patch({ tool: 'select' }); }}
                            under={gone.map((line, index) => <span key={index} className="pointer-events-none absolute" style={{ ...place(line.x - 1, line.coverTop, line.width + 2, line.y + (line.height * 1.03) - line.coverTop), background: line.paper }} />)}
                        >
                            {options.tool === 'change' && lines?.filter((line) => !isGone(line)).map((line, index) => (
                                <button key={index} type="button" onClick={() => replaceLine(line)} aria-label={`Change: ${joinLine(line)}`} className="absolute cursor-text rounded-[1px] border border-[#1f49ff]/50 hover:border-[#1f49ff] hover:bg-[#1f49ff]/15 focus-visible:outline-[#1f49ff]" style={place(line.left - 1, line.top - 1, line.right - line.left + 2, line.bottom - line.top + 2)} />
                            ))}
                        </EditCanvas>
                    </div>
                </div>
            </div>
        );
    };
    return Stage;
};

/** Settings of the thing that is selected. */
export const SelectedPanel = ({ options, onChange }: Pick<PanelProps<EditorState>, 'options' | 'onChange'>) => {
    const selected = options.overlays.find((overlay) => overlay.id === options.selectedId);
    if (!selected) return null;
    const set = (patch: Partial<OverlayObject>) => onChange(edit.change(options, selected.id, patch));
    const { kind } = selected;
    return (
        <div className="space-y-4">
            <div className="space-y-1">
                <h2 className="type-title text-xl">{overlayName(selected)}</h2>
                <p className="text-[0.95rem] text-ink-soft pointer-coarse:hidden">{overlayHelp(selected)}</p>
            </div>
            {kind === 'text' && (
                <>
                    <Slider label="Size" min={5} max={96} value={Math.round(selected.fontSize)} format={(value) => `${value} pt`} onChange={(fontSize) => set({ fontSize, height: Math.max(selected.height, fontSize * 1.4) })} />
                    <ColorField label="Colour" value={selected.color} onChange={(color) => set({ color })} />
                    <Segmented label="Align" value={selected.align} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} onChange={(align) => set({ align })} />
                    <Toggle label="Bold" checked={selected.bold} onChange={(bold) => set({ bold })} />
                </>
            )}
            {(kind === 'highlight' || kind === 'whiteout') && <ColorField label="Colour" value={selected.color} presets={kind === 'highlight' ? ['#fde047', '#86efac', '#93c5fd', '#f9a8d4'] : ['#ffffff', '#000000', '#f5f5f5']} onChange={(color) => set({ color })} />}
            {'stroke' in selected && (
                <>
                    <ColorField label="Line colour" value={selected.stroke} onChange={(stroke) => set({ stroke })} />
                    <Slider label="Line width" min={0.5} max={20} step={0.5} value={selected.strokeWidth} format={(value) => `${value} pt`} onChange={(strokeWidth) => set({ strokeWidth })} />
                </>
            )}
            {(kind === 'rect' || kind === 'ellipse') && (
                <>
                    <Toggle label="Fill it" checked={selected.fill !== null} onChange={(on) => set({ fill: on ? '#ffffff' : null })} />
                    {selected.fill !== null && <ColorField label="Fill colour" value={selected.fill} onChange={(fill) => set({ fill })} />}
                </>
            )}
            {(kind === 'image' || kind === 'rect' || kind === 'ellipse') && <Slider label="Width" min={8} max={Math.round(edit.pageSize(options).width)} value={Math.round(selected.width)} format={(value) => `${value} pt`} onChange={(width) => set(withWidth(selected, width))} />}
            {kind !== 'whiteout' && <Slider label="Strength" min={0.1} max={1} step={0.05} value={selected.opacity} format={(value) => `${Math.round(value * 100)}%`} onChange={(opacity) => set({ opacity })} />}
            {(kind === 'text' || kind === 'image' || kind === 'rect' || kind === 'ellipse') && <Slider label="Angle" min={-180} max={180} value={selected.rotation} format={(value) => `${value}\u00b0`} onChange={(rotation) => set({ rotation })} />}
            <div className="flex flex-wrap gap-1.5">
                <Button look="secondary" size="sm" onClick={() => { const copied = edit.duplicate(options, selected.id); placeItem(copied.selectedId, () => onChange(copied)); }}>Copy</Button>
                {options.sizes.length > 1 && <Button look="secondary" size="sm" onClick={() => { onChange(edit.onEveryPage(options, selected.id)); toast.success('Placed on every page'); }}>On every page</Button>}
                <Button look="secondary" size="sm" onClick={() => onChange({ ...edit.keep(options), overlays: [...options.overlays.filter((overlay) => overlay !== selected), selected] })}>To the front</Button>
                <Button look="danger" size="sm" onClick={() => removeItem(options, selected.id, onChange)}>Delete</Button>
            </div>
        </div>
    );
};
