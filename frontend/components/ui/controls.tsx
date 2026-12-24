'use client';

import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

import { COLOUR_NAMES, type NamedColour } from '@/lib/colours';
import { parsePageRanges } from '@/lib/splitUtils';
import { cn } from '@/lib/utils';
import type { NinePosition } from '@/service/operations/options';

const inputClass = 'min-h-11 w-full rounded-md border-2 border-rule-strong bg-sheet px-3 text-ink placeholder:text-ink-faint hover:border-ink-faint focus:border-ink focus:outline-none aria-[invalid=true]:border-danger';

/** Ties the line under a field to it, so a screen reader reads both. */
const noted = (id: string, note: unknown) => (note ? { 'aria-describedby': `${id}-note` } : {});

/** `alert` is for an answer that came after a run. While someone types, the line under the main button says it at the next pause. */
export const Field = ({ label, hint, error, alert = false, children, htmlFor }: { label: string; hint?: ReactNode; error?: string | null; alert?: boolean; children: ReactNode; htmlFor: string }) => (
    <div>
        <label htmlFor={htmlFor} className="mb-1.5 block font-semibold">{label}</label>
        {children}
        {error ? <p id={`${htmlFor}-note`} role={alert ? 'alert' : undefined} className="mt-1.5 text-[0.95rem] text-danger">{error}</p> : hint ? <p id={`${htmlFor}-note`} className="mt-1.5 text-[0.95rem] text-ink-soft">{hint}</p> : null}
    </div>
);

export const TextField = ({ label, hint, error, alert, value, onChange, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { label: string; hint?: ReactNode; error?: string | null; alert?: boolean; value: string; onChange: (value: string) => void }) => {
    const id = useId();
    return (
        <Field label={label} hint={hint} error={error} alert={alert} htmlFor={id}>
            <input id={id} {...noted(id, error || hint)} className={inputClass} value={value} aria-invalid={Boolean(error)} onChange={(event) => onChange(event.target.value)} {...props} />
        </Field>
    );
};

export const TextArea = ({ label, hint, value, onChange, rows = 3, placeholder }: { label: string; hint?: ReactNode; value: string; onChange: (value: string) => void; rows?: number; placeholder?: string }) => {
    const id = useId();
    return (
        <Field label={label} hint={hint} htmlFor={id}>
            <textarea id={id} {...noted(id, hint)} rows={rows} placeholder={placeholder} className={cn(inputClass, 'py-2.5')} value={value} onChange={(event) => onChange(event.target.value)} />
        </Field>
    );
};

export const NumberField = ({ label, hint, value, onChange, min = 0, max = 9999, step = 1, unit }: { label: string; hint?: ReactNode; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; unit?: string }) => {
    const id = useId();
    return (
        <Field label={label} hint={hint} htmlFor={id}>
            <div className="flex items-center gap-2">
                <input
                    id={id} {...noted(id, hint)} type="number" inputMode="decimal" min={min} max={max} step={step} className={cn(inputClass, 'max-w-32')}
                    value={Number.isFinite(value) ? value : ''}
                    onChange={(event) => onChange(event.target.value === '' ? Number.NaN : Number(event.target.value))}
                    onBlur={() => onChange(Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min)}
                />
                {unit && <span className="text-ink-soft">{unit}</span>}
            </div>
        </Field>
    );
};

export const SelectField = <Value extends string>({ label, hint, value, onChange, options }: { label: string; hint?: ReactNode; value: Value; onChange: (value: Value) => void; options: { value: Value; label: string }[] }) => {
    const id = useId();
    return (
        <Field label={label} hint={hint} htmlFor={id}>
            <select id={id} {...noted(id, hint)} className={cn(inputClass, 'pr-8')} value={value} onChange={(event) => onChange(event.target.value as Value)}>
                {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
        </Field>
    );
};

export interface Choice<Value> {
    value: Value;
    label: string;
    hint?: string;
    disabled?: boolean;
}

/** Choices that need a word of explanation. */
export const ChoiceList = <Value extends string | number>({ label, value, onChange, options }: { label: string; value: Value; onChange: (value: Value) => void; options: Choice<Value>[] }) => {
    const name = useId();
    return (
        <fieldset>
            <legend className="mb-1.5 font-semibold">{label}</legend>
            <div className="space-y-1.5">
                {options.map((option) => (
                    <label key={option.value} className="flex cursor-pointer gap-3 rounded-md bg-well p-3 has-[:checked]:bg-band has-[:checked]:text-on-band has-[:disabled]:cursor-default has-[:disabled]:text-ink-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-ink">
                        <input type="radio" name={name} value={option.value} className="mt-1 size-4.5 shrink-0 accent-(--action) focus:outline-none" disabled={option.disabled} checked={option.value === value} onChange={() => onChange(option.value)} />
                        <span>
                            <span className="block font-semibold">{option.label}</span>
                            {option.hint && <span className="block text-[0.95rem] opacity-85">{option.hint}</span>}
                        </span>
                    </label>
                ))}
            </div>
        </fieldset>
    );
};

/** Short choices side by side. */
export const Segmented = <Value extends string | number>({ label, value, onChange, options }: { label: string; value: Value; onChange: (value: Value) => void; options: { value: Value; label: ReactNode; title?: string }[] }) => {
    const name = useId();
    return (
        <fieldset>
            <legend className="mb-1.5 font-semibold">{label}</legend>
            <div className="flex flex-wrap gap-1.5 rounded-md bg-well p-1">
                {options.map((option) => (
                    <label key={option.value} title={option.title} className="flex min-h-9 flex-1 cursor-pointer items-center justify-center whitespace-nowrap rounded-sm px-3 text-center hover:bg-rule/50 has-[:checked]:bg-action has-[:checked]:font-semibold has-[:checked]:text-on-action has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink pointer-coarse:min-h-11">
                        <input type="radio" name={name} value={option.value} className="sr-only" checked={option.value === value} onChange={() => onChange(option.value)} />
                        {option.label}
                    </label>
                ))}
            </div>
        </fieldset>
    );
};

export const Toggle = ({ label, hint, checked, onChange }: { label: string; hint?: ReactNode; checked: boolean; onChange: (checked: boolean) => void }) => (
    <label className="flex cursor-pointer gap-3 py-0.5">
        <input type="checkbox" className="size-6 shrink-0 accent-(--action)" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        <span>
            <span className="block">{label}</span>
            {hint && <span className="block text-[0.95rem] text-ink-soft">{hint}</span>}
        </span>
    </label>
);

export const Slider = ({ label, value, onChange, min, max, step = 1, format = String }: { label: string; value: number; onChange: (value: number) => void; min: number; max: number; step?: number; format?: (value: number) => string }) => {
    const id = useId();
    return (
        <div>
            <div className="mb-1 flex items-baseline justify-between gap-3">
                <label htmlFor={id} className="font-semibold">{label}</label>
                <output htmlFor={id} className="text-ink-soft tabular-nums">{format(value)}</output>
            </div>
            <input id={id} type="range" className="h-8 w-full accent-(--action)" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
        </div>
    );
};

export const ColorField = ({ label, value, onChange, presets = ['#000000', '#b8102f', '#001489', '#00603a', '#ffffff'] }: { label: string; value: string; onChange: (value: string) => void; presets?: readonly NamedColour[] }) => {
    const id = useId();
    return (
        <Field label={label} htmlFor={id}>
            <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
                {presets.map((preset) => (
                    <button
                        key={preset} type="button" aria-label={COLOUR_NAMES[preset]} title={COLOUR_NAMES[preset]} aria-pressed={value.toLowerCase() === preset} onClick={() => onChange(preset)}
                        className="size-9 rounded-full border-2 border-rule-strong forced-color-adjust-none aria-pressed:border-4 aria-pressed:border-ink pointer-coarse:size-11" style={{ background: preset }}
                    />
                ))}
                <input id={id} type="color" value={value} onChange={(event) => onChange(event.target.value)} className="h-9 w-12 cursor-pointer rounded-md border-2 border-rule-strong bg-sheet p-0.5" />
            </div>
        </Field>
    );
};

export const rangeProblem = (ranges: string, pageCount: number | null): string | null => {
    if (!ranges.trim()) return null;
    const result = parsePageRanges(ranges, pageCount ?? 100_000);
    return result.ok ? null : result.error;
};

/** Page numbers such as "1-3, 8". Empty means every page. */
export const PagesField = ({ label = 'Pages', value, onChange, pageCount, required = false }: { label?: string; value: string; onChange: (value: string) => void; pageCount: number | null; required?: boolean }) => (
    <TextField
        label={label} value={value} onChange={onChange} placeholder={required ? 'For example 1-3, 8' : 'All pages'} inputMode="text" autoComplete="off"
        error={rangeProblem(value, pageCount)} hint={required ? undefined : 'For example 1-3, 8. Leave empty for all.'}
    />
);

const SPOTS: NinePosition[] = ['top-left', 'top-center', 'top-right', 'middle-left', 'middle-center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'];

/** A small page with the places something can stand. */
export const PositionGrid = <Position extends NinePosition>({ label, value, onChange, spots = SPOTS as Position[] }: { label: string; value: Position; onChange: (value: Position) => void; spots?: Position[] }) => {
    const name = useId();
    return (
        <fieldset>
            <legend className="mb-1.5 font-semibold">{label}</legend>
            <div className="grid h-36 w-28 grid-cols-3 grid-rows-3 rounded-sm border-2 border-rule-strong bg-sheet p-1">
                {SPOTS.map((spot) => (spots.includes(spot as Position) ? (
                    <label key={spot} className="flex cursor-pointer items-center justify-center rounded-sm hover:bg-rule/60 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-ink">
                        <input type="radio" name={name} className="peer sr-only" checked={value === spot} onChange={() => onChange(spot as Position)} aria-label={spot.replace('-', ' ')} />
                        <span className="size-3 rounded-full border-2 border-rule-strong peer-checked:size-5 peer-checked:border-action peer-checked:bg-action" />
                    </label>
                ) : <span key={spot} />))}
            </div>
        </fieldset>
    );
};
