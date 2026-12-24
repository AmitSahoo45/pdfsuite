'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Button from '@/components/ui/button';
import { useFocusAfterFix } from '@/hook/useFocusAfterFix';
import { useToolFiles } from '@/hook/useToolFiles';
import { useToolRun } from '@/hook/useToolRun';
import { brokenProblem } from '@/lib/brokenFiles';
import { focusWhenLost } from '@/lib/focusWhenLost';
import { count, formatBytes } from '@/lib/format';
import { takeHandoff } from '@/lib/handoff';
import { dropSpare, runOperation } from '@/lib/runOperation';
import { cn } from '@/lib/utils';
import { warmTool } from '@/lib/warmUp';
import { whenIdle } from '@/lib/whenIdle';
import type { OperationId } from '@/types/operation';
import type { ToolDefinition } from '@/types/tool';
import type { ToolUi } from '@/types/workspace';

import DropSheet from './DropSheet';
import FileGrid from './FileGrid';
import ResultView from './ResultView';
import RunningView from './RunningView';

/** Hides the text under the tool while someone works. */
export const useWorkspaceFlag = (on: boolean) => {
    useEffect(() => {
        if (!on) return;
        document.documentElement.dataset.workspace = 'on';
        return () => { delete document.documentElement.dataset.workspace; };
    }, [on]);
};

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

// Each tool brings its own options type; the workspace only passes them on.
 
const ToolWorkspace = ({ tool, ui }: { tool: ToolDefinition; ui: ToolUi<any> }) => {
    const { files, actions, dropzone } = useToolFiles(tool);
    const { state, start, cancel, reset } = useToolRun();
    const [options, setOptions] = useState(ui.defaults);
    const { Panel, Stage, Start, Details } = ui;

    const onChange = useCallback((patch: object) => setOptions((old: object) => ({ ...old, ...patch })), []);

    // Boxes, signatures and typed values belong to the file they were made for. Dropping another one starts afresh.
    const only = tool.maxFiles === 1 ? files[0]?.id : undefined;
    const [seen, setSeen] = useState(only);
    if (only !== seen) {
        setSeen(only);
        if (seen) setOptions(ui.defaults);
    }
    // The run and the result of the old file go too.
    useEffect(() => () => {
        cancel();
        reset();
    }, [cancel, only, reset]);

    useEffect(() => {
        // The home page hands over everything that was dropped there.
        const handed = takeHandoff();
        if (handed.length > 0) actions.add(handed);
    }, [actions]);

    useEffect(() => {
        const onPaste = (event: ClipboardEvent) => {
            const pasted = [...(event.clipboardData?.files ?? [])];
            if (pasted.length > 0 && !isTyping(event.target)) actions.add(pasted);
        };
        window.addEventListener('paste', onPaste);
        return () => window.removeEventListener('paste', onPaste);
    }, [actions]);

    const working = files.length > 0;
    useWorkspaceFlag(working);

    // A file that comes to a finished job belongs to the next one, so the files show again instead of the result.
    const amount = useRef(files.length);
    useEffect(() => {
        const more = files.length > amount.current;
        amount.current = files.length;
        if (more && state.phase === 'done') reset();
    }, [files.length, reset, state.phase]);

    // Again after each run, because a run uses up its worker.
    const resting = state.phase === 'idle' || state.phase === 'failed';
    useEffect(() => (resting ? whenIdle(() => warmTool(tool)) : undefined), [resting, tool]);
    useEffect(() => dropSpare, []);

    // The pressed button goes away with its screen. Running and finished jobs look after the focus themselves.
    const chooseButton = useRef<HTMLButtonElement>(null);
    const summary = useRef<HTMLParagraphElement>(null);
    const runButton = useRef<HTMLButtonElement>(null);
    const screen = working ? state.phase : 'start';
    const lastScreen = useRef(screen);
    useEffect(() => {
        const before = lastScreen.current;
        lastScreen.current = screen;
        if (before === screen) return;
        if (screen === 'start') focusWhenLost(chooseButton.current);
        else if (screen === 'idle' || screen === 'failed') focusWhenLost(before === 'running' && !runButton.current?.disabled ? runButton.current : summary.current);
    }, [screen]);

    // A full tool takes "Add more" away, while the screen stays.
    const canAdd = files.length < tool.maxFiles;
    useEffect(() => {
        const frame = requestAnimationFrame(() => focusWhenLost(summary.current));
        return () => cancelAnimationFrame(frame);
    }, [canAdd]);
    useFocusAfterFix(files, summary);

    const problem = useMemo(() => {
        const minimum = ui.minFiles ?? 1;
        if (files.length < minimum) return `Add ${minimum === 2 && files.length === 1 ? 'one more file' : `at least ${minimum} files`}.`;
        if (files.some((file) => file.status === 'reading')) return 'Reading the files.';
        const broken = brokenProblem(files);
        if (broken) return tool.id === 'repair' ? ui.problem?.(files, options) ?? null : broken;
        if (!ui.keepsLocked && files.some((file) => file.status === 'locked')) return 'Some files are still locked.';
        return ui.problem?.(files, options) ?? null;
    }, [files, options, tool.id, ui]);

    const run = () => {
        if (problem) return;
        const inputs = files.map(({ name, blob, rotation }) => ({ name, blob, rotation }));
        void start(async (context) => (ui.run ? ui.run(inputs, options, context) : runOperation(tool.id as OperationId, inputs, ui.prepare ? await ui.prepare(options, files) : options, context)), files.reduce((sum, file) => sum + file.size, 0));
        window.scrollTo({ top: 0 });
    };
    const restart = () => {
        actions.clear();
        reset();
        setOptions(ui.defaults);
    };

    const { getRootProps, getInputProps, isDragActive } = dropzone;
    const named = Stage !== undefined && files.length === 1;
    const label = typeof ui.action === 'string' ? ui.action : ui.action(files, options);

    return (
        <div {...getRootProps()} className={cn('outline-none', working && 'min-h-[70vh]')}>
            <input {...getInputProps()} aria-label={`Choose ${tool.inputNoun}`} />
            {!working && <DropSheet tool={tool} onOpen={actions.open} isDragActive={isDragActive} buttonRef={chooseButton}>{Start && <Start add={actions.add} />}</DropSheet>}
            {working && state.phase === 'running' && <RunningView id={tool.id} progress={state.progress} onCancel={cancel} />}
            {working && state.phase === 'done' && (
                <ResultView tool={tool} run={state.run} onAgain={reset} onRestart={restart} childrenFirst={ui.detailsFirst}>
                    {Details && <Details details={state.run.details} files={files} />}
                </ResultView>
            )}
            {working && (state.phase === 'idle' || state.phase === 'failed') && (
                <div className={cn('flex flex-col gap-6', Panel && 'lg:grid', Panel && (ui.wide ? 'lg:grid-cols-[minmax(0,1fr)_19rem]' : 'lg:grid-cols-[minmax(0,1fr)_21rem]'))}>
                    <div className="min-w-0">
                        <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-on-band">
                            <p ref={summary} tabIndex={-1} className={cn('flex min-w-0 flex-1 outline-none', named ? 'basis-44' : 'basis-28')}>
                                {/* File cards carry the names. A tool that shows the pages instead has to say whose pages they are. */}
                                <span className="truncate">{named ? files[0].name : count(files.length, 'file')}</span>
                                <span className="shrink-0">, {formatBytes(files.reduce((sum, file) => sum + file.size, 0))}</span>
                                {ui.canSort && files.length > 1 && <span className="shrink-0 max-sm:hidden">. Drag to change the order.</span>}
                            </p>
                            <div className="-mr-2 ml-auto flex flex-wrap justify-end sm:mr-0 sm:gap-x-2">
                                {ui.canSort && files.length > 1 && <Button look="quiet" size="sm" className="text-on-band max-sm:px-2" onClick={actions.sort}>Sort by name</Button>}
                                {/* On wide screens the cards end with a tile for this. */}
                                {canAdd && <Button look="quiet" size="sm" className={cn('text-on-band max-sm:px-2', !Stage && 'sm:hidden')} onClick={actions.open}>Add more</Button>}
                                <Button look="quiet" size="sm" className="text-on-band max-sm:px-2" onClick={restart}>{files.length === 1 ? 'Other file' : 'Remove all'}</Button>
                            </div>
                        </div>
                        {Stage
                            ? <Stage key={only} files={files} options={options} onChange={onChange} actions={actions} />
                            : <FileGrid files={files} actions={actions} canSort={ui.canSort} canRotate={ui.canRotate} keepsLocked={ui.keepsLocked} canAdd={canAdd} />}
                    </div>
                    {/* On small screens the bar has to stick over the files as well, so this column has no box of its own there. */}
                    <div className={cn('contents', Panel && 'lg:sticky lg:top-20 lg:flex lg:max-h-[calc(100dvh-11.5rem)] lg:flex-col lg:self-start')}>
                        {Panel && <div id="tool-panel" tabIndex={-1} className="space-y-5 bg-sheet p-5 text-ink outline-none lg:min-h-0 lg:overflow-y-auto"><Panel key={only} options={options} onChange={onChange} files={files} /></div>}
                        <div className={cn('run-bar sticky bottom-0 z-20 -mx-4 bg-sheet px-4 py-2.5 text-ink sm:mx-0 sm:px-5 sm:py-4 lg:static lg:shrink-0', Panel ? 'max-lg:-mt-6 lg:border-t lg:border-rule' : 'sm:mx-auto sm:w-full sm:max-w-md')}>
                            {state.phase === 'failed' && <p role="alert" className="mb-3 break-words rounded-md bg-danger-soft p-3 text-danger">{state.message}</p>}
                            <Button ref={runButton} size="lg" className="w-full" onClick={run} disabled={problem !== null} aria-describedby="run-hint">{label}</Button>
                            <p id="run-hint" className={cn('mt-2 text-center text-[0.95rem] text-ink-soft', !problem && 'sr-only')} aria-live="polite">{problem}</p>
                        </div>
                    </div>
                </div>
            )}
            {working && isDragActive && canAdd && (
                <div className="pointer-events-none fixed inset-4 z-50 flex items-center justify-center rounded-md border-4 border-dashed border-action bg-sheet/90">
                    <p className="type-title text-3xl text-ink">Let go to add the files</p>
                </div>
            )}
        </div>
    );
};

export default ToolWorkspace;
