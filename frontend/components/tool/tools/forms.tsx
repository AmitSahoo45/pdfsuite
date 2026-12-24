'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Button from '@/components/ui/button';
import { Segmented, TextArea, TextField, Toggle } from '@/components/ui/controls';
import { TOOLS } from '@/constants/tools';
import { usePageSizes, usePdfDocument } from '@/hook/usePdfDocument';
import { announce } from '@/lib/announce';
import { boxAfter, middleSpot } from '@/lib/boxes';
import { focusSoon } from '@/lib/focusSoon';
import { count } from '@/lib/format';
import type { FieldValue, FieldWidget, FormFieldInfo } from '@/lib/formFields';
import { loadFormReader } from '@/lib/reader';
import { isSmallScreen } from '@/lib/smallScreen';
import { cn, uuid } from '@/lib/utils';
import * as o from '@/service/operations/options';
import type { PanelProps, StageProps, ToolUi } from '@/types/workspace';

import BoxLayer from '../BoxLayer';
import FileGrid from '../FileGrid';
import { ZoomButtons, useWidth } from '../PageBoard';
import PageCanvas from '../PageCanvas';
import ToolWorkspace from '../ToolWorkspace';

type NewField = Omit<o.NewField, 'value' | 'options'> & { id: string; choices: string };

interface Options {
    mode: 'fill' | 'add';
    /** Null until the form was read. */
    fields: FormFieldInfo[] | null;
    /** An Adobe LiveCycle form without normal fields, which the tool refuses. */
    liveCycle: boolean;
    values: Record<string, FieldValue>;
    add: NewField[];
    kind: o.NewField['kind'];
    selected: string | null;
    flatten: boolean;
}

const KINDS: { value: o.NewField['kind']; label: string; width: number; height: number }[] = [
    { value: 'text', label: 'Text', width: 0.32, height: 0.026 },
    { value: 'checkbox', label: 'Tick box', width: 0.026, height: 0.018 },
    { value: 'dropdown', label: 'List', width: 0.28, height: 0.026 },
    { value: 'radio', label: 'One of several', width: 0.3, height: 0.07 },
];

const HAND = 'z-10 rounded-[2px] border border-[#1f49ff]/40 bg-[#dbe4ff]/80 text-black hover:border-[#1f49ff] focus:bg-white focus:outline-2 focus:outline-[#1f49ff]';

/** Printed tick boxes are often smaller than a finger can hit, so the place around them counts as well. */
const LEAST_TICK = 24;

interface FieldInputProps {
    field: FormFieldInfo;
    widget: FieldWidget;
    value: FieldValue;
    onValue: (name: string, value: FieldValue) => void;
    pageWidth: number;
    pageHeight: number;
    first: boolean;
}

/** Only the field that changed is drawn again while someone types, also in a form with thousands of them. */
const FieldInput = memo(function FieldInput({ field, widget, value, onValue, pageWidth, pageHeight, first }: FieldInputProps) {
    const [left, top, width, height] = [widget.x * pageWidth, widget.y * pageHeight, widget.width * pageWidth, widget.height * pageHeight];
    const style = { left, top, width, height };
    const change = (next: FieldValue) => onValue(field.name, next);
    const shared = { style, disabled: field.readOnly, 'aria-label': field.label, 'aria-required': field.required, title: field.label };
    if (field.kind === 'signature') return <span className="absolute flex items-center justify-center border border-dashed border-[#1f49ff]/60 text-[0.8rem] text-[#001489]" style={style}>Sign with Sign PDF</span>;
    if (field.kind === 'checkbox' || field.kind === 'radio') {
        const [wide, high] = [Math.max(LEAST_TICK, width), Math.max(LEAST_TICK, height)];
        const tick = { ...shared, style: { width, height }, className: cn(HAND, 'relative shrink-0 accent-[#001489]') };
        return (
            <label className="absolute flex items-center justify-center" style={{ left: left - ((wide - width) / 2), top: top - ((high - height) / 2), width: wide, height: high }}>
                {field.kind === 'checkbox'
                    ? <input type="checkbox" {...tick} checked={value === true} onChange={(event) => change(event.target.checked)} />
                    : <input type="radio" name={field.name} {...tick} aria-label={`${field.label}: ${widget.option}`} checked={value === widget.option} onChange={() => change(widget.option ?? '')} />}
            </label>
        );
    }
    // The largest text grows with a page that was made larger.
    const fontSize = Math.max(8, Math.min(Math.max(16, pageWidth / 56), height * (field.multiline ? 0.2 : 0.62)));
    if (field.kind === 'dropdown') return (
        <select {...shared} style={{ ...style, fontSize }} className={cn(HAND, 'absolute px-0.5')} value={String(value)} onChange={(event) => change(event.target.value)}>
            <option value="" />
            {field.options.map((option) => <option key={option}>{option}</option>)}
        </select>
    );
    if (field.kind === 'list') return (
        <select multiple {...shared} className={cn(HAND, 'absolute')} value={Array.isArray(value) ? value : [String(value)]} onChange={(event) => change([...event.target.selectedOptions].map((option) => option.value))}>
            {field.options.map((option) => <option key={option}>{option}</option>)}
        </select>
    );
    const text = { ...shared, style: { ...style, fontSize }, maxLength: field.maxLength, value: String(value), tabIndex: first ? 0 : -1, autoComplete: 'off' };
    return field.multiline
        ? <textarea {...text} className={cn(HAND, 'absolute resize-none px-1')} onChange={(event) => change(event.target.value)} />
        : <input type="text" {...text} className={cn(HAND, 'absolute px-1')} onChange={(event) => change(event.target.value)} />;
});

const Sheet = memo(PageCanvas);

const takeOut = ({ add }: Options, onChange: PanelProps<Options>['onChange'], gone: NewField) => {
    onChange({ add: add.filter((field) => field !== gone), selected: null });
    announce(`${gone.name} removed.`);
};

const Stage = ({ files, options, onChange, actions }: StageProps<Options>) => {
    const [file] = files;
    const ready = file.status === 'ready';
    const { doc } = usePdfDocument(ready ? file.blob : null);
    const sizes = usePageSizes(doc);
    const { ref, width: room } = useWidth<HTMLDivElement>();
    const [zoom, setZoom] = useState(1);
    const [problem, setProblem] = useState('');
    const values = useRef(options.values);
    values.current = options.values;

    useEffect(() => {
        if (!ready || options.fields) return;
        let gone = false;
        (async () => {
            const [{ loadUnprotectedPdf }, { hasXfa, readFormFields }] = await loadFormReader();
            const form = await loadUnprotectedPdf(new Uint8Array(await file.blob.arrayBuffer()));
            const xfa = hasXfa(form);
            const fields = readFormFields(form);
            const liveCycle = xfa && fields.length === 0;
            if (!gone) onChange({ fields, liveCycle, mode: fields.length > 0 || liveCycle ? 'fill' : 'add' });
        })().catch(() => { if (!gone) { onChange({ fields: [], mode: 'add' }); setProblem('The fields of this form could not be read. You can still add new ones.'); } });
        return () => { gone = true; };
    }, [file.blob, onChange, options.fields, ready]);

    const set = useCallback((name: string, value: FieldValue) => {
        values.current = { ...values.current, [name]: value };
        onChange({ values: values.current });
    }, [onChange]);

    const byPage = useMemo(() => {
        const pages: { key: string; field: FormFieldInfo; widget: FieldWidget; first: boolean }[][] = [];
        for (const field of options.fields ?? [])
            field.widgets.forEach((widget, index) => { (pages[widget.page] ??= []).push({ key: `${field.name}/${index}`, field, widget, first: index === 0 }); });
        return pages;
    }, [options.fields]);

    if (!ready) return <FileGrid files={files} actions={actions} canAdd={false} />;
    // In the width of a phone the fields of a page would be 13 pixels high, so there it is wider than the screen and scrolls.
    const width = Math.min(isSmallScreen() ? Math.max(room, 800) : room, 900) * zoom;
    const kind = KINDS.find(({ value }) => value === options.kind)!;
    const drawField = (page: number, frame: { x: number; y: number; width: number; height: number }) => {
        const size = frame.width > 0 ? frame : { ...frame, width: kind.width, height: kind.height };
        const id = uuid();
        const number = options.add.filter((field) => field.kind === options.kind).length + 1;
        onChange({
            add: [...options.add, { id, kind: options.kind, page, name: `${kind.label} ${number}`, choices: 'Yes\nNo', ...size, x: Math.min(size.x, 1 - size.width), y: Math.min(size.y, 1 - size.height), multiline: size.height > 0.05 && options.kind === 'text' }],
            selected: id,
        });
        focusSoon(`[data-box="${id}"]`);
    };
    const removeField = (field: NewField, next: string | undefined) => {
        takeOut(options, onChange, field);
        focusSoon(next ? `[data-box="${next}"]` : `#add-field-${field.page}`);
    };
    return (
        <div ref={ref}>
            {problem && <p role="alert" className="mb-3 text-on-band">{problem}</p>}
            {options.fields === null && <p className="mb-3 text-on-band">Looking for fields.</p>}
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-on-band">
                {options.mode === 'add' && (
                    <p className="grow basis-72">
                        {options.fields?.length === 0 && 'This PDF has no form fields yet. '}
                        <span className="pointer-coarse:hidden">Click or drag</span><span className="hidden pointer-coarse:inline">Tap</span> on a page to add a field there, or use the button above the page.
                    </p>
                )}
                <span className="ml-auto"><ZoomButtons zoom={zoom} onZoom={(next) => setZoom(Math.min(next ?? 1, 2))} /></span>
            </div>
            <div className="overflow-x-auto overflow-y-hidden">
                <ol className="space-y-5">
                    {sizes.map((size, page) => {
                        const height = (width * size.height) / size.width;
                        const own = byPage[page] ?? [];
                        const added = options.add.filter((field) => field.page === page);
                        return (
                            <li key={page} className="mx-auto scheme-light" style={{ width }} aria-label={`Page ${page + 1}`}>
                                {options.mode === 'add' && (
                                    <Button
                                        id={`add-field-${page}`} look="secondary" size="sm" className="sticky left-1.5 m-1.5 flex w-fit"
                                        onClick={() => drawField(page, middleSpot([...added, ...own.map(({ widget }) => widget)], kind.width, kind.height))}
                                    >
                                        Add a field to page {page + 1}
                                    </Button>
                                )}
                                <div className="relative bg-white" style={{ height }}>
                                    {/* In fill mode the browser's own fields stand where the printed ones are. */}
                                    <Sheet doc={doc} index={page} width={width} withoutAnnotations={(options.fields?.length ?? 0) > 0} className="size-full" />
                                    <div className="isolate">
                                        {own.map(({ key, field, widget, first }) => (
                                            <FieldInput key={key} field={field} widget={widget} first={first} pageWidth={width} pageHeight={height} value={options.values[field.name] ?? field.value} onValue={set} />
                                        ))}
                                    </div>
                                    {options.mode === 'add' ? (
                                        <BoxLayer
                                            boxes={added} selected={options.selected} onSelect={(selected) => onChange({ selected })} least={0.012} scrolls onDraw={(frame) => drawField(page, frame)}
                                            onRemove={(id) => removeField(added.find((field) => field.id === id)!, boxAfter(added, id))}
                                            onChange={(id, frame) => onChange({ add: options.add.map((field) => (field.id === id ? { ...field, ...frame } : field)) })} label={(field) => field.name} boxClass="border border-[#1f49ff] bg-[#dbe4ff]/85 text-[#001489]"
                                        >
                                            {(field) => {
                                                if (field.kind === 'checkbox') return <span className="absolute left-1/2 top-1/2 size-full min-h-6 min-w-6 -translate-x-1/2 -translate-y-1/2" />;
                                                if (field.kind === 'radio') return <span className="pointer-events-none flex h-full flex-col justify-around overflow-hidden px-1 text-[0.8rem] leading-none">{field.choices.split('\n').filter(Boolean).map((choice) => <span key={choice}>{'\u25cb'} {choice}</span>)}</span>;
                                                return <span className="pointer-events-none block truncate px-1 text-[0.8rem] leading-tight">{field.name}</span>;
                                            }}
                                        </BoxLayer>
                                    ) : added.map((field) => <span key={field.id} className="absolute border border-[#1f49ff]/50 bg-[#dbe4ff]/80" style={{ left: `${field.x * 100}%`, top: `${field.y * 100}%`, width: `${field.width * 100}%`, height: `${field.height * 100}%` }} />)}
                                </div>
                            </li>
                        );
                    })}
                </ol>
            </div>
        </div>
    );
};

const Panel = ({ options, onChange }: PanelProps<Options>) => {
    if (options.liveCycle) return <p role="alert">This is an Adobe LiveCycle form, which this tool cannot fill in. Open it in Adobe Acrobat.</p>;
    const fields = options.fields ?? [];
    const filled = fields.filter((field) => { const value = options.values[field.name] ?? field.value; return Array.isArray(value) ? value.length > 0 : Boolean(value); }).length;
    const missing = fields.filter((field) => field.required && !(options.values[field.name] ?? field.value));
    const selected = options.add.find((field) => field.id === options.selected);
    // The buttons for one field go away with it, and the kinds take their place.
    const toKinds = () => focusSoon('#field-kinds :checked');
    const set = (patch: Partial<NewField>) => onChange({ add: options.add.map((field) => (field.id === selected?.id ? { ...field, ...patch } : field)) });
    return (
        <>
            <Segmented label="What to do" value={options.mode} options={[{ value: 'fill', label: 'Fill in' }, { value: 'add', label: 'Add fields' }]} onChange={(mode) => onChange({ mode, selected: null })} />
            {options.mode === 'fill' && (
                <>
                    <p>
                        {fields.length > 0 ? `${filled} of ${count(fields.length, 'field')} filled in.` : 'There is nothing to fill in yet. Add fields first, or write on the page with Edit PDF.'}
                        {fields.length > 0 && <span className="pointer-coarse:hidden"> Press Tab to go to the next one.</span>}
                    </p>
                    {missing.length > 0 && <p className="rounded-md bg-warn-soft p-3">Still needed: {missing.slice(0, 6).map((field) => field.label).join(', ')}{missing.length > 6 ? ' and more' : ''}</p>}
                    {Object.keys(options.values).length > 0 && <Button look="quiet" size="sm" onClick={() => { onChange({ values: {} }); focusSoon('#tool-panel :checked'); }}>Undo what I filled in</Button>}
                </>
            )}
            {options.mode === 'add' && !selected && <div id="field-kinds"><Segmented label="Kind of field" value={options.kind} options={KINDS.map(({ value, label }) => ({ value, label }))} onChange={(kind) => onChange({ kind })} /></div>}
            {options.mode === 'add' && selected && (
                <>
                    <TextField label="Name of the field" value={selected.name} onChange={(name) => set({ name })} hint="Screen readers say it, and programs find the answer by it." />
                    {(selected.kind === 'dropdown' || selected.kind === 'radio') && <TextArea label="Choices" rows={4} hint="One on each line" value={selected.choices} onChange={(choices) => set({ choices })} />}
                    {selected.kind === 'text' && <Toggle label="Several lines" checked={Boolean(selected.multiline)} onChange={(multiline) => set({ multiline })} />}
                    <Toggle label="Must be filled in" checked={Boolean(selected.required)} onChange={(required) => set({ required })} />
                    <div className="flex gap-2">
                        <Button look="secondary" size="sm" onClick={() => { onChange({ selected: null }); toKinds(); }}>Done</Button>
                        <Button look="danger" size="sm" onClick={() => { takeOut(options, onChange, selected); toKinds(); }}>Delete field</Button>
                    </div>
                </>
            )}
            <Toggle label="Lock the answers" hint="Turns the form into normal text that nobody can change." checked={options.flatten} onChange={(flatten) => onChange({ flatten })} />
        </>
    );
};

const ui: ToolUi<Options> = {
    defaults: { mode: 'fill', fields: null, liveCycle: false, values: {}, add: [], kind: 'text', selected: null, flatten: false },
    action: 'Save PDF',
    problem: (_files, options) => {
        if (options.fields === null) return 'Looking for fields.';
        if (options.liveCycle) return 'Choose another file.';
        if (options.fields.length + options.add.length === 0) return 'Add a field first.';
        return Object.keys(options.values).length + options.add.length === 0 && !options.flatten ? 'Nothing was filled in or added yet.' : null;
    },
    prepare: ({ values, add, flatten }): o.FormsOptions => ({
        values, flatten,
        add: add.map(({ id: _id, choices, ...field }) => ({ ...field, options: choices.split('\n').map((choice) => choice.trim()).filter(Boolean) })),
    }),
    Stage, Panel,
};

const Forms = () => <ToolWorkspace tool={TOOLS.forms} ui={ui} />;

export default Forms;
