'use client';

import { useEffect, useState } from 'react';

import Button from '@/components/ui/button';
import { NumberField, PagesField, Segmented, rangeProblem } from '@/components/ui/controls';
import { TOOLS } from '@/constants/tools';
import { usePageSizes, usePdfDocument, type PageSize } from '@/hook/usePdfDocument';
import { rangesToPages } from '@/lib/pageRanges';
import type { PdfjsDocument } from '@/lib/pdfjs';
import { loadReader } from '@/lib/reader';
import type { CropArea, CropOptions } from '@/service/operations/options';
import type { PanelProps, StageProps, ToolUi } from '@/types/workspace';

import BoxLayer from '../BoxLayer';
import FileGrid from '../FileGrid';
import { LargePage, PageSwitch } from '../PageBoard';
import ToolWorkspace from '../ToolWorkspace';

interface Options extends CropOptions {
    scope: 'all' | 'some' | 'single';
    page: number;
    size: PageSize | null;
}

const WHOLE: CropArea = { x: 0, y: 0, width: 1, height: 1 };
const START: CropArea = { x: 0.08, y: 0.06, width: 0.84, height: 0.88 };
const MM = 25.4 / 72;

/** The part of a page that has something on it, with a little air around it. */
const inkArea = async (doc: PdfjsDocument, index: number): Promise<CropArea | null> => {
    const { renderPdfjsPage } = await loadReader();
    const page = await doc.getPage(index + 1);
    const { canvas } = await renderPdfjsPage(page, { scale: 400 / page.getViewport({ scale: 1 }).width });
    const { width, height } = canvas;
    const { data } = (canvas.getContext('2d') as OffscreenCanvasRenderingContext2D).getImageData(0, 0, width, height);
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let y = 0; y < height; y += 1)
        for (let x = 0; x < width; x += 1) {
            const at = ((y * width) + x) * 4;
            if (data[at] > 245 && data[at + 1] > 245 && data[at + 2] > 245) continue;
            left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
    canvas.width = 0;
    if (right < 0) return null;
    const air = 6;
    const [x, y] = [Math.max(0, left - air), Math.max(0, top - air)];
    return { x: x / width, y: y / height, width: (Math.min(width, right + air) - x) / width, height: (Math.min(height, bottom + air) - y) / height };
};

const union = (a: CropArea, b: CropArea): CropArea => {
    const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
    return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

const areaOf = (options: Options): CropArea => (options.scope === 'single' ? options.perPage?.[options.page] ?? WHOLE : options.area);

const change = (options: Options, area: CropArea): Partial<Options> => (options.scope === 'single' ? { perPage: { ...options.perPage, [options.page]: area } } : { area });

const Stage = ({ files, options, onChange, actions }: StageProps<Options>) => {
    const [file] = files;
    const { doc } = usePdfDocument(file.status === 'ready' ? file.blob : null);
    const sizes = usePageSizes(doc);
    const [busy, setBusy] = useState(false);
    const size = sizes[options.page];

    useEffect(() => { if (size && size !== options.size) onChange({ size }); }, [onChange, options.size, size]);
    if (file.status !== 'ready') return <FileGrid files={files} actions={actions} canAdd={false} />;

    const trim = async () => {
        if (!doc) return;
        setBusy(true);
        const pages = options.scope === 'single' ? [options.page] : [...(rangesToPages(options.scope === 'some' ? options.ranges : '', doc.numPages, 'all') ?? [])].slice(0, 80);
        let area: CropArea | null = null;
        for (const page of pages) {
            const found = await inkArea(doc, page).catch(() => null);
            if (found) area = area ? union(area, found) : found;
        }
        if (area) onChange(change(options, area));
        setBusy(false);
    };

    const area = areaOf(options);
    const kept = options.scope !== 'some' || (rangesToPages(options.ranges, doc?.numPages ?? 0, 'all')?.has(options.page) ?? true);
    return (
        <div>
            <PageSwitch page={options.page} total={doc?.numPages ?? file.pages ?? 1} onPage={(page) => onChange({ page })}>
                <Button look="quiet" size="sm" className="text-on-band" onClick={trim} disabled={busy || !doc}>{busy ? 'Looking for the edges' : 'Trim white edges'}</Button>
                <Button look="quiet" size="sm" className="text-on-band" onClick={() => onChange(change(options, WHOLE))}>Whole page</Button>
            </PageSwitch>
            <LargePage doc={doc} page={options.page} size={size}>
                {kept && (
                    <BoxLayer boxes={[{ id: 'area', ...area }]} selected="area" onSelect={() => { /* there is only one */ }} onChange={(_id, frame) => onChange(change(options, frame))} label={() => 'Part to keep'} least={0.03} boxClass="shadow-[0_0_0_9999px_rgb(0_20_137/0.45)]" />
                )}
            </LargePage>
        </div>
    );
};

const Panel = ({ options, onChange, files }: PanelProps<Options>) => {
    const area = areaOf(options);
    const { width, height } = options.size ?? { width: 595, height: 842 };
    const edges = { Top: area.y * height, Left: area.x * width, Right: (1 - area.x - area.width) * width, Bottom: (1 - area.y - area.height) * height };
    const setEdge = (name: keyof typeof edges, millimetres: number) => {
        if (!Number.isFinite(millimetres)) return;
        const next = { ...edges, [name]: Math.max(0, millimetres / MM) };
        const x = Math.min(next.Left / width, 0.97);
        const y = Math.min(next.Top / height, 0.97);
        onChange(change(options, { x, y, width: Math.max(0.03, 1 - x - (next.Right / width)), height: Math.max(0.03, 1 - y - (next.Bottom / height)) }));
    };
    return (
        <>
            <Segmented label="Crop" value={options.scope} options={[{ value: 'all', label: 'All pages' }, { value: 'some', label: 'Some' }, { value: 'single', label: 'One by one' }]} onChange={(scope) => onChange({ scope })} />
            {options.scope === 'some' && <PagesField value={options.ranges} onChange={(ranges) => onChange({ ranges })} pageCount={files[0]?.pages ?? null} />}
            {options.scope === 'single' && <p className="text-ink-soft">Each page keeps its own area. Pages you do not touch stay as they are.</p>}
            <div className="grid grid-cols-2 gap-4">
                {(Object.keys(edges) as (keyof typeof edges)[]).map((name) => <NumberField key={name} label={`Cut off ${name.toLowerCase()}`} unit="mm" min={0} step={1} value={Math.round(edges[name] * MM * 10) / 10} onChange={(value) => setEdge(name, value)} />)}
            </div>
            <p>New size: {Math.round(area.width * width * MM)} by {Math.round(area.height * height * MM)} mm</p>
            <p className="text-[0.95rem] text-ink-soft">What you cut off is hidden, not erased. Use Redact PDF to remove private text for good.</p>
        </>
    );
};

const same = (area: CropArea) => area.width > 0.999 && area.height > 0.999;

const ui: ToolUi<Options> = {
    defaults: { area: START, ranges: '', perPage: {}, scope: 'all', page: 0, size: null },
    action: 'Crop PDF',
    problem: (files, options) => {
        if (options.scope === 'some' && rangeProblem(options.ranges, files[0]?.pages ?? null)) return 'Check the page numbers.';
        if (options.scope === 'single') return Object.values(options.perPage ?? {}).some((area) => !same(area)) ? null : 'Drag the edges of a page first.';
        return same(options.area) ? 'Drag the edges first.' : null;
    },
    prepare: ({ area, ranges, perPage, scope }): CropOptions => (scope === 'single' ? { area: WHOLE, ranges: '', perPage } : { area, ranges: scope === 'some' ? ranges : '' }),
    Stage, Panel,
};

const Crop = () => <ToolWorkspace tool={TOOLS.crop} ui={ui} />;

export default Crop;
