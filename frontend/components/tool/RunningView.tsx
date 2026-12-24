'use client';

import { useEffect, useRef } from 'react';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import Button from '@/components/ui/button';
import { getToolGroup } from '@/constants/tools';
import { announce } from '@/lib/announce';
import { focusWhenLost } from '@/lib/focusWhenLost';
import type { OperationProgress } from '@/types/operation';
import type { ToolId } from '@/types/tool';

const RunningView = ({ id, progress, onCancel }: { id: ToolId; progress: OperationProgress; onCancel: () => void }) => {
    const percent = progress.fraction === null ? null : Math.round(Math.min(1, progress.fraction) * 100);
    const { label } = progress;

    const bar = useRef<HTMLDivElement>(null);
    useEffect(() => focusWhenLost(bar.current), []);

    // The text counts pages or megabytes. Read out is only what is new besides the numbers; the bar has the rest.
    const said = useRef('');
    useEffect(() => {
        const gist = label.replace(/\d+/g, '');
        if (gist === said.current) return;
        said.current = gist;
        announce(label);
    }, [label]);

    return (
        <div data-stock={getToolGroup(id).stock} className="mx-auto flex max-w-xl flex-col items-center bg-sheet px-6 py-14 text-center text-ink">
            <ToolGlyph id={id} loop className="h-28 w-36" />
            <p className="mt-6 min-h-14 break-words text-lg">{label}</p>
            <div
                ref={bar} tabIndex={-1} role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}
                className="mt-1 h-3 w-full overflow-hidden rounded-full bg-rule outline-none"
            >
                <div className={percent === null ? 'h-full w-1/3 animate-pulse rounded-full bg-action' : 'h-full rounded-full bg-action transition-[width] duration-300'} style={percent === null ? undefined : { width: `${Math.max(3, percent)}%` }} />
            </div>
            <Button look="secondary" className="mt-8" onClick={() => { onCancel(); announce('Cancelled.'); }}>Cancel</Button>
        </div>
    );
};

export default RunningView;
