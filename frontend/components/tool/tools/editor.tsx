'use client';

import { ArrowUpRight, Circle, Eraser, Highlighter, Image as ImageIcon, Minus, MousePointer2, PenLine, Redo2, Square, TextCursorInput, Type, Undo2, ZoomIn, ZoomOut, type LucideIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';

import EditCanvas from '@/components/edit/EditCanvas';
import Button from '@/components/ui/button';
import { ColorField, Segmented, Slider, Toggle } from '@/components/ui/controls';
import { usePageSizes, usePdfDocument } from '@/hook/usePdfDocument';
import { measureUiText } from '@/lib/editTextWrap';
import type { PdfjsDocument } from '@/lib/pdfjs';
import { readPicture } from '@/lib/pickPicture';
import { loadReader, loadTextLines } from '@/lib/reader';
import { cn, uuid } from '@/lib/utils';
import type { EditTool, OverlayObject, PageLayout } from '@/types/editOverlay';
import type { TextLine } from '@/types/pdfLayout';
import type { PanelProps, StageProps } from '@/types/workspace';

import FileGrid from '../FileGrid';
import { PageSwitch, useWidth } from '../PageBoard';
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

const SIGN_TOOLS: ToolChoice[] = EDIT_TOOLS.filter(({ id }) => ['select', 'text', 'ink', 'image'].includes(id));

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** Lines of the page that can be replaced. They are read only when someone asks for them. */
const useTextLines = (doc: PdfjsDocument | null, page: number, on: boolean): TextLine[] | null => {
    const [found, setFound] = useState<{ key: string; lines: TextLine[] } | null>(null);
    const key = String(page);
    useEffect(() => {
        if (!on || !doc) return;
        let gone = false;
        (async () => {
            const { readPage } = await loadTextLines();
            const { lines } = await readPage(await doc.getPage(page + 1), page);
            if (!gone) setFound({ key: String(page), lines });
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

export const editorStage = (mode: 'edit' | 'sign') => {
    const tools = mode === 'edit' ? EDIT_TOOLS : SIGN_TOOLS;

    const Stage = ({ files, options, onChange, actions }: StageProps<EditorState>) => {
        const [file] = files;
        const ready = file.status === 'ready';
        const { doc, failed } = usePdfDocument(ready ? file.blob : null);
        const sizes = usePageSizes(doc);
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

        const pages = doc?.numPages ?? 1;
        useEffect(() => { if (size && (size !== state.current.pageSize || pages !== state.current.pages)) patch({ pageSize: size, pages }); }, [pages, patch, size]);

        useEffect(() => {
            const onKeyDown = (event: KeyboardEvent) => {
                if (isTyping(event.target)) return;
                const { selectedId } = state.current;
                const command = event.ctrlKey || event.metaKey;
                const key = event.key.toLowerCase();
                const step = event.shiftKey ? 10 : 1;
                const by = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key];
                if (command && key === 'z') patch(event.shiftKey ? edit.redo(state.current) : edit.undo(state.current));
                else if (command && key === 'y') patch(edit.redo(state.current));
                else if (command && key === 'd' && selectedId) patch(edit.duplicate(state.current, selectedId));
                else if ((key === 'delete' || key === 'backspace') && selectedId) patch(edit.remove(state.current, selectedId));
                else if (key === 'escape') patch({ selectedId: null, tool: 'select' });
                else if (by && selectedId) patch(edit.nudge(state.current, selectedId, by[0], by[1]));
                else return;
                event.preventDefault();
            };
            window.addEventListener('keydown', onKeyDown);
            return () => window.removeEventListener('keydown', onKeyDown);
        }, [patch]);

        const renderPage = useCallback(async (index: number, canvas: HTMLCanvasElement, scale: number, signal?: AbortSignal) => {
            if (!doc) return;
            const { renderPdfjsPage } = await loadReader();
            const drawing = await renderPdfjsPage(await doc.getPage(index + 1), { scale: scale * Math.min(2, window.devicePixelRatio || 1) });
            if (signal?.aborted) return;
            canvas.width = drawing.canvas.width;
            canvas.height = drawing.canvas.height;
            canvas.getContext('2d')?.drawImage(drawing.canvas, 0, 0);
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

        const pick = (tool: EditorState['tool']) => {
            if (tool === 'image') picture.current?.click();
            else patch({ tool, selectedId: null });
            setEditingId(null);
        };
        const addPicture = async (chosen: File | undefined) => {
            if (!chosen) return;
            try {
                patch(edit.addPicture(state.current, await readPicture(chosen)));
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
            const id = uuid();
            patch(edit.add(state.current, [{
                id, kind: 'text', pageIndex: options.page, x: line.left, y: line.baseline - fontSize, width: Math.max((lineWidth * 1.03) + 2, next - line.left), height: fontSize * 1.35, rotation: 0, opacity: 1, content: text, fontSize, color, bold, align: 'left',
            }], { removed: [...state.current.removed, { page: options.page, x: line.left, y: line.top, width: lineWidth, height: line.bottom - line.top, paper: `rgb(${red} ${green} ${blue})` }] }));
            setEditingId(id);
        };
        const gone = options.removed.filter((line) => line.page === options.page);
        const isGone = (line: TextLine) => gone.some((entry) => Math.abs(entry.x - line.left) < 0.5 && Math.abs(entry.y - line.top) < 0.5);
        const place = (x: number, y: number, w: number, h: number) => ({ left: x * scale, top: y * scale, width: w * scale, height: h * scale });

        return (
            <div>
                <div role="toolbar" aria-label="Tools" className="mb-3 flex flex-wrap items-center gap-1 bg-sheet p-1.5 text-ink">
                    {tools.map(({ id, label, icon: Icon }) => (
                        <button key={id} type="button" onClick={() => pick(id)} aria-pressed={options.tool === id} title={label} className="flex min-h-10 items-center gap-2 rounded-md px-2.5 hover:bg-rule/60 aria-pressed:bg-action aria-pressed:text-on-action">
                            <Icon className="size-5" aria-hidden="true" /><span className={cn((id === 'select' || !['change', 'text', 'image'].includes(id)) && mode === 'edit' ? 'sr-only' : 'max-sm:sr-only')}>{label}</span>
                        </button>
                    ))}
                    <span className="ml-auto flex items-center">
                        <Button look="quiet" size="sm" className="px-2.5" aria-label="Undo" title="Undo (Ctrl Z)" disabled={options.past.length === 0} onClick={() => patch(edit.undo(state.current))}><Undo2 className="size-5" aria-hidden="true" /></Button>
                        <Button look="quiet" size="sm" className="px-2.5" aria-label="Redo" title="Redo (Ctrl Y)" disabled={options.future.length === 0} onClick={() => patch(edit.redo(state.current))}><Redo2 className="size-5" aria-hidden="true" /></Button>
                    </span>
                    <input ref={picture} type="file" accept="image/*" className="hidden" onChange={(event) => { void addPicture(event.target.files?.[0]); event.target.value = ''; }} />
                </div>
                <PageSwitch page={options.page} total={pages} onPage={goTo}>
                    {options.tool === 'change' && <p className="mr-2">{lines === null ? 'Reading the text' : lines.length === 0 ? 'This page has no text that can be changed. OCR PDF can read scans.' : 'Click the line you want to change.'}</p>}
                    <Button look="quiet" size="sm" className="px-2 text-on-band" aria-label="Smaller" onClick={() => setZoom(Math.max(0.25, scale / 1.2))}><ZoomOut className="size-5" aria-hidden="true" /></Button>
                    <Button look="quiet" size="sm" className="min-w-16 text-on-band tabular-nums" title="Fit to the window" onClick={() => setZoom(null)}>{Math.round(scale * 100)}%</Button>
                    <Button look="quiet" size="sm" className="px-2 text-on-band" aria-label="Larger" onClick={() => setZoom(Math.min(4, scale * 1.2))}><ZoomIn className="size-5" aria-hidden="true" /></Button>
                </PageSwitch>
                <div className={cn('grid gap-3', strip && 'lg:grid-cols-[6.5rem_minmax(0,1fr)]')}>
                    {strip && <PageStrip doc={doc} pages={pages} current={options.page} changed={changed} onPage={goTo} />}
                    <div ref={room} className="min-w-0">
                        <EditCanvas
                            layout={layout} overlays={own} imageUrls={options.urls} tool={options.tool === 'change' ? 'select' : options.tool as EditTool} zoom={scale} selectedId={options.selectedId} editingTextId={editingId}
                            onSelect={(selectedId) => patch({ selectedId })} onEditingText={setEditingId} onAddOverlay={(overlay) => patch(edit.add(state.current, [overlay]))}
                            onLiveUpdate={(id, overlay) => patch({ overlays: state.current.overlays.map((entry) => (entry.id === id ? overlay : entry)) })}
                            onCaptureHistory={() => patch(edit.keep(state.current))} setOverlays={setOwn} onUpdateOverlay={(id, values) => patch(edit.change(state.current, id, values))}
                            renderPage={renderPage} onFinish={() => { if (!['ink', 'highlight', 'whiteout'].includes(state.current.tool)) patch({ tool: 'select' }); }}
                            under={gone.map((line, index) => <span key={index} className="pointer-events-none absolute" style={{ ...place(line.x - 1, line.y, line.width + 2, line.height), background: line.paper }} />)}
                        >
                            {options.tool === 'change' && lines?.filter((line) => !isGone(line)).map((line, index) => (
                                <button key={index} type="button" onClick={() => replaceLine(line)} aria-label={`Change: ${joinLine(line)}`} className="absolute cursor-text rounded-[1px] outline-1 outline-[#1f49ff]/50 hover:bg-[#1f49ff]/15 hover:outline-2 hover:outline-[#1f49ff]" style={place(line.left - 1, line.top - 1, line.right - line.left + 2, line.bottom - line.top + 2)} />
                            ))}
                        </EditCanvas>
                    </div>
                </div>
            </div>
        );
    };
    return Stage;
};

const NAMES: Record<OverlayObject['kind'], string> = { text: 'Text', image: 'Picture', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', ink: 'Drawing', highlight: 'Highlight', whiteout: 'White-out' };

/** Settings of the thing that is selected. */
export const SelectedPanel = ({ options, onChange }: Pick<PanelProps<EditorState>, 'options' | 'onChange'>) => {
    const selected = options.overlays.find((overlay) => overlay.id === options.selectedId);
    if (!selected) return null;
    const set = (patch: Partial<OverlayObject>) => onChange(edit.change(options, selected.id, patch));
    const { kind } = selected;
    return (
        <div className="space-y-4">
            <h2 className="type-title text-xl">{NAMES[kind]}</h2>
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
            {kind !== 'whiteout' && <Slider label="Strength" min={0.1} max={1} step={0.05} value={selected.opacity} format={(value) => `${Math.round(value * 100)}%`} onChange={(opacity) => set({ opacity })} />}
            {(kind === 'text' || kind === 'image' || kind === 'rect' || kind === 'ellipse') && <Slider label="Angle" min={-180} max={180} value={selected.rotation} format={(value) => `${value}\u00b0`} onChange={(rotation) => set({ rotation })} />}
            <div className="flex flex-wrap gap-1.5">
                <Button look="secondary" size="sm" onClick={() => onChange(edit.duplicate(options, selected.id))}>Copy</Button>
                {options.pages > 1 && <Button look="secondary" size="sm" onClick={() => { onChange(edit.onEveryPage(options, selected.id)); toast.success('Placed on every page'); }}>On every page</Button>}
                <Button look="secondary" size="sm" onClick={() => onChange({ ...edit.keep(options), overlays: [...options.overlays.filter((overlay) => overlay !== selected), selected] })}>To the front</Button>
                <Button look="danger" size="sm" onClick={() => onChange(edit.remove(options, selected.id))}>Delete</Button>
            </div>
        </div>
    );
};
