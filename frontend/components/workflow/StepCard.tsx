'use client';

import { ArrowDown, ArrowUp, X } from 'lucide-react';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import { SIMPLE_UIS } from '@/components/tool/tools/simple';
import { TOOLS, getToolGroup } from '@/constants/tools';
import type { WorkflowTool } from '@/lib/workflow';
import type { ToolFile } from '@/types/workspace';

export interface Step {
    /** Stays the same when steps move. */
    key: string;
    id: WorkflowTool;
    // Each tool has its own options type; its own panel reads them.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    options: any;
}

const iconButton = 'inline-flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-sheet/60 disabled:opacity-35';

interface Props {
    step: Step;
    index: number;
    total: number;
    /** Only the first step knows its files beforehand. */
    files: ToolFile[];
    problem: string | null;
    open: boolean;
    onToggle: () => void;
    onChange: (patch: object) => void;
    onMove: (by: -1 | 1) => void;
    onRemove: () => void;
}

const StepCard = ({ step, index, total, files, problem, open, onToggle, onChange, onMove, onRemove }: Props) => {
    const { name } = TOOLS[step.id];
    const Panel = SIMPLE_UIS[step.id]?.Panel;
    return (
        <li data-stock={getToolGroup(step.id).stock}>
            <div className="glyph-host flex items-center gap-2 bg-band p-3 text-on-band">
                <span className="type-title w-6 shrink-0 text-center text-2xl text-band-title" aria-hidden="true">{index + 1}</span>
                <ToolGlyph id={step.id} className="h-11 w-13 shrink-0" />
                <h3 className="type-title min-w-0 flex-1 text-lg">{name}</h3>
                <button type="button" className={iconButton} disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move ${name} up`}><ArrowUp className="size-5" aria-hidden="true" /></button>
                <button type="button" className={iconButton} disabled={index === total - 1} onClick={() => onMove(1)} aria-label={`Move ${name} down`}><ArrowDown className="size-5" aria-hidden="true" /></button>
                <button type="button" className={iconButton} onClick={onRemove} aria-label={`Remove ${name}`}><X className="size-5" aria-hidden="true" /></button>
            </div>
            <div className="bg-sheet px-4 py-2 text-ink">
                {problem && <p className="py-1.5 font-semibold text-danger">{problem}</p>}
                {Panel ? (
                    <>
                        <button type="button" aria-expanded={open} onClick={onToggle} className="min-h-10 font-semibold underline decoration-2 underline-offset-4">{open ? 'Hide settings' : 'Settings'}</button>
                        {open && <div className="space-y-5 pb-4 pt-3"><Panel options={step.options} onChange={onChange} files={files} /></div>}
                    </>
                ) : <p className="py-1.5 text-ink-soft">Nothing to set here.</p>}
            </div>
        </li>
    );
};

export default StepCard;
