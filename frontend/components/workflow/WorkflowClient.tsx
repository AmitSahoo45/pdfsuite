'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'react-hot-toast';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import DropSheet from '@/components/tool/DropSheet';
import FileGrid from '@/components/tool/FileGrid';
import ResultView from '@/components/tool/ResultView';
import RunningView from '@/components/tool/RunningView';
import { useWorkspaceFlag } from '@/components/tool/ToolWorkspace';
import { SIMPLE_UIS } from '@/components/tool/tools/simple';
import Button from '@/components/ui/button';
import { TextField } from '@/components/ui/controls';
import { TOOLS, getToolGroup } from '@/constants/tools';
import { WORKFLOW_PRESETS, type WorkflowStep } from '@/constants/workflows';
import { useFocusAfterFix } from '@/hook/useFocusAfterFix';
import { useToolFiles } from '@/hook/useToolFiles';
import { useToolRun } from '@/hook/useToolRun';
import { isAccepted } from '@/lib/accepts';
import { announce } from '@/lib/announce';
import { brokenProblem } from '@/lib/brokenFiles';
import { movedTo } from '@/lib/dragMessages';
import { focusCard } from '@/lib/focusCard';
import { focusSoon } from '@/lib/focusSoon';
import { focusWhenLost } from '@/lib/focusWhenLost';
import { count } from '@/lib/format';
import { takeHandoff } from '@/lib/handoff';
import { dropSpare, runOperation } from '@/lib/runOperation';
import { isSmallScreen } from '@/lib/smallScreen';
import { cn, uuid } from '@/lib/utils';
import { warmTool } from '@/lib/warmUp';
import { whenIdle } from '@/lib/whenIdle';
import { WORKFLOW_TOOLS, forSaving, loadWorkflows, orderProblem, runWorkflow, storeWorkflows, toolsAfter, type SavedWorkflow, type WorkflowTool } from '@/lib/workflow';
import type { ToolDefinition } from '@/types/tool';

import StepCard, { type Step } from './StepCard';

/** All that some first step can open. */
const ANY_FILE: ToolDefinition['accept'] = Object.assign({}, ...WORKFLOW_TOOLS.map((id) => TOOLS[id].accept));

const makeStep = ({ id, options }: WorkflowStep): Step => ({ key: uuid(), id, options: { ...SIMPLE_UIS[id]?.defaults, ...options } });

/** True when someone has to type or choose something before the step can run. */
const isUnfinished = ({ id, options }: Step): boolean => Boolean(SIMPLE_UIS[id]?.problem?.([], options));

const Strip = ({ steps }: { steps: WorkflowStep[] }) => (
    <span className="flex">
        {steps.map(({ id }, index) => <span key={index} data-stock={getToolGroup(id).stock} className="flex min-w-0 flex-1 items-center justify-center bg-band py-3"><ToolGlyph id={id} className="h-11 w-full max-w-14" /></span>)}
    </span>
);

/** A workflow to start from. `loaded` marks the one whose steps stand below. */
const Card = ({ name, text, steps, loaded, onLoad, children }: { name: string; text: string; steps: WorkflowStep[]; loaded: boolean; onLoad: () => void; children?: ReactNode }) => (
    <li className={cn('flex flex-col bg-sheet', loaded && 'outline-3 -outline-offset-3 outline-action')}>
        <button type="button" onClick={onLoad} aria-current={loaded} className="glyph-host flex w-full flex-1 flex-col text-left hover:bg-well">
            <Strip steps={steps} />
            <span className="block p-4"><span className="block break-words font-semibold">{name}</span><span className="mt-1 block text-[0.95rem] text-ink-soft">{text}</span></span>
        </button>
        {children}
    </li>
);

const WorkflowClient = () => {
    const [name, setName] = useState('');
    /** Id of the card that was loaded last. */
    const [loaded, setLoaded] = useState<string | null>(null);
    const [steps, setSteps] = useState<Step[]>([]);
    const [saved, setSaved] = useState<SavedWorkflow[]>([]);
    const [open, setOpen] = useState<string | null>(null);
    const [picking, setPicking] = useState(true);
    const { state, start, cancel, reset } = useToolRun();

    const empty = steps.length === 0;
    const first = TOOLS[steps[0]?.id ?? 'merge'];
    /** The workflow as one tool: takes what its first step takes, and all that one could take as long as there is none. */
    const tool = useMemo<ToolDefinition>(() => ({
        ...first, name: 'This workflow', slug: 'workflow', maxFiles: 100, runsOn: 'device', next: [], ...(empty && { accept: ANY_FILE, inputNoun: 'PDFs, pictures and Office files' }),
    }), [empty, first]);
    const { files, actions, dropzone } = useToolFiles(tool);
    const { getRootProps, getInputProps, isDragActive } = dropzone;
    /** Set when the steps came from an own workflow, which is then the one to save to. */
    const current = saved.find(({ id }) => id === loaded)?.id ?? null;

    const examplesHeading = useRef<HTMLHeadingElement>(null);
    const ownList = useRef<HTMLUListElement>(null);
    const stepsHeading = useRef<HTMLHeadingElement>(null);
    const stepList = useRef<HTMLOListElement>(null);
    const chooseButton = useRef<HTMLButtonElement>(null);
    const fileCount = useRef<HTMLParagraphElement>(null);
    const runButton = useRef<HTMLButtonElement>(null);

    /** On a small screen the steps stand far below the cards, so without this a tap on a card would seem to do nothing. */
    const showSteps = () => {
        const small = isSmallScreen();
        stepsHeading.current?.focus({ preventScroll: small });
        if (small) stepsHeading.current?.scrollIntoView();
    };

    const load = (workflow: { id: string; name: string; steps: WorkflowStep[] }) => {
        const made = workflow.steps.map(makeStep);
        setName(workflow.name);
        setLoaded(workflow.id);
        setSteps(made);
        setOpen(made.find(isUnfinished)?.key ?? null);
        setPicking(false);
    };

    useEffect(() => {
        const mine = loadWorkflows();
        setSaved(mine);
        const wanted = new URLSearchParams(window.location.search).get('start');
        const asked = [...WORKFLOW_PRESETS, ...mine].find(({ id }) => id === wanted);
        if (asked) load(asked);
        // The browser went there already, but own workflows come later and push the steps down.
        if (window.location.hash === '#steps') requestAnimationFrame(showSteps);
        // Only once: later the address and the storage follow the screen.
    }, []);

    /** Files from the home page were not added here, so the focus stays above the steps, which come next. */
    const handedOver = useRef(false);
    useEffect(() => {
        const handed = takeHandoff();
        if (handed.length === 0) return;
        handedOver.current = handed.some((file) => isAccepted(file, ANY_FILE));
        actions.add(handed);
    }, [actions]);

    const busy = state.phase === 'running' || state.phase === 'done';
    useWorkspaceFlag(busy);
    const canWarm = !busy && !empty;
    useEffect(() => (canWarm ? whenIdle(() => warmTool(first)) : undefined), [canWarm, first]);
    useEffect(() => dropSpare, []);

    // The pressed button goes away with its screen. Running and finished jobs look after the focus themselves.
    const { phase } = state;
    const hasFiles = files.length > 0;
    const before = useRef({ phase, hasFiles });
    useEffect(() => {
        const last = before.current;
        before.current = { phase, hasFiles };
        if (busy) return;
        if (last.phase === 'running') {
            focusWhenLost(runButton.current);
            // A run starts at the top of the page, but what went wrong stands next to the button.
            runButton.current?.scrollIntoView({ block: 'center' });
        } else if (last.phase === 'done' && hasFiles) showSteps();
        else if (last.phase === 'done') chooseButton.current?.focus();
        else if (last.hasFiles !== hasFiles) {
            if (!handedOver.current) focusWhenLost(hasFiles ? fileCount.current : chooseButton.current);
            handedOver.current = false;
        }
    }, [busy, hasFiles, phase]);
    useFocusAfterFix(files, fileCount);

    /** They stay in the list, because the first step can still change. */
    const unfit = empty ? [] : files.filter(({ blob }) => !isAccepted(blob, first.accept));

    const misplaced = steps.map((_, index) => orderProblem(steps, index));
    const missing = steps.map(({ id, options }, index) => SIMPLE_UIS[id]?.problem?.(index === 0 ? files : [], options) ?? null);
    const problems = steps.map((_, index) => misplaced[index] ?? missing[index]);
    const firstProblem = problems.findIndex((problem) => problem !== null);
    const problem = empty ? 'Add a step first.'
        : firstProblem >= 0 ? `Step ${firstProblem + 1}: ${problems[firstProblem]}`
            : files.length === 0 ? 'Add the files.'
                : unfit.length > 0 ? `${first.name} cannot open ${unfit.length === files.length ? 'these files' : `${unfit.length} of the files`}. Remove ${unfit.length === 1 ? 'it' : 'them'}, or change the first step.`
                    : files.some(({ status }) => status === 'reading') ? 'Reading the files.'
                        : (steps[0].id === 'repair' ? null : brokenProblem(files)) ?? (files.some(({ status }) => status === 'locked') ? 'Some files are still locked.' : null);

    const add = (id: WorkflowTool) => {
        const step = makeStep({ id });
        setSteps([...steps, step]);
        setOpen(isUnfinished(step) ? step.key : null);
        setPicking(false);
        focusSoon(`[data-step="${step.key}"]`);
    };
    const pick = () => {
        setPicking(true);
        focusSoon('#next-step');
    };
    const move = (index: number, by: -1 | 1) => {
        const next = [...steps];
        [next[index], next[index + by]] = [next[index + by], next[index]];
        setSteps(next);
        announce(movedTo({ name: TOOLS[steps[index].id].name, place: index + by + 1, total: steps.length }));
    };
    const remove = (index: number) => {
        setSteps(steps.filter((_, at) => at !== index));
        announce(`${TOOLS[steps[index].id].name} removed.`);
        focusCard(stepList.current, index, stepsHeading.current);
    };
    const save = () => {
        const id = current ?? uuid();
        const entry: SavedWorkflow = { id, name: name.trim() || steps.map((step) => TOOLS[step.id].name).join(', '), steps: steps.map((step) => ({ id: step.id, options: forSaving(step.options) })) };
        const next = saved.some((item) => item.id === id) ? saved.map((item) => (item.id === id ? entry : item)) : [...saved, entry];
        if (!storeWorkflows(next)) { toast.error('Your browser does not let this page save anything.'); return; }
        setSaved(next);
        setLoaded(id);
        setName(entry.name);
        toast.success('Workflow saved on this device. Passwords are not saved.');
    };
    const forget = (index: number) => {
        const next = saved.filter((_, at) => at !== index);
        storeWorkflows(next);
        setSaved(next);
        announce(`${saved[index].name} deleted.`);
        if (next.length > 0) focusCard(ownList.current, index);
        else examplesHeading.current?.focus();
    };
    const startEmpty = () => { setName(''); setLoaded(null); setSteps([]); setPicking(true); showSteps(); };

    const run = () => {
        if (problem) return;
        void start(async (context) => {
            const ready = await Promise.all(steps.map(async (step, index) => {
                const prepare = SIMPLE_UIS[step.id]?.prepare;
                return { id: step.id, options: prepare ? await prepare(step.options, index === 0 ? files : []) : step.options };
            }));
            return runWorkflow(ready, files.map(({ name: file, blob, rotation }) => ({ name: file, blob, rotation })), context, runOperation);
        }, files.reduce((sum, file) => sum + file.size, 0));
        window.scrollTo({ top: 0 });
    };

    const options = toolsAfter(steps);
    const showPicker = picking || empty;

    if (state.phase === 'running') {
        const at = Number(state.progress.label.match(/^Step (\d+)/)?.[1] ?? 1) - 1;
        return <RunningView id={steps[Math.min(at, steps.length - 1)].id} progress={state.progress} onCancel={cancel} />;
    }
    if (state.phase === 'done') return <ResultView tool={tool} run={state.run} onAgain={reset} onRestart={() => { actions.clear(); reset(); }} />;

    return (
        <div className="space-y-10">
            <section aria-labelledby="examples">
                <h2 ref={examplesHeading} id="examples" tabIndex={-1} className="type-title text-2xl outline-none">Start from an example</h2>
                <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {WORKFLOW_PRESETS.map((preset) => (
                        <Card key={preset.id} name={preset.name} text={preset.text} steps={preset.steps} loaded={!empty && loaded === preset.id} onLoad={() => { load(preset); showSteps(); }} />
                    ))}
                </ul>
            </section>

            {saved.length > 0 && (
                <section aria-labelledby="yours">
                    <h2 id="yours" className="type-title text-2xl">Yours</h2>
                    <ul ref={ownList} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        {saved.map((item, index) => (
                            <Card key={item.id} name={item.name} text={count(item.steps.length, 'step')} steps={item.steps} loaded={!empty && loaded === item.id} onLoad={() => { load(item); showSteps(); }}>
                                <Button look="quiet" size="sm" data-remove className="m-1 self-start" onClick={() => forget(index)} aria-label={`Delete ${item.name}`}>Delete</Button>
                            </Card>
                        ))}
                    </ul>
                </section>
            )}

            <div className="grid gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
                <section aria-labelledby="steps" className="min-w-0">
                    <div className="flex items-baseline justify-between">
                        <h2 ref={stepsHeading} id="steps" tabIndex={-1} className="type-title text-3xl outline-none">Steps</h2>
                        {!empty && <Button look="quiet" size="sm" onClick={startEmpty}>Start empty</Button>}
                    </div>
                    <ol ref={stepList} className="mt-4 space-y-3">
                        {steps.map((step, index) => (
                            <StepCard
                                key={step.key} step={step} index={index} total={steps.length} files={index === 0 ? files : []} misplaced={misplaced[index]} missing={missing[index]}
                                open={open === step.key} onToggle={() => setOpen(open === step.key ? null : step.key)}
                                onChange={(patch) => setSteps((all) => all.map((item) => (item.key === step.key ? { ...item, options: { ...item.options, ...patch } } : item)))}
                                onMove={(by) => move(index, by)} onRemove={() => remove(index)}
                            />
                        ))}
                    </ol>
                    {options.length > 0 && !showPicker && <Button look="secondary" className="mt-3 w-full" onClick={pick}>Add a step</Button>}
                    {options.length > 0 && showPicker && (
                        <div className="mt-3 bg-sheet p-4">
                            <h3 id="next-step" tabIndex={-1} className="font-semibold outline-none">{empty ? 'What happens first?' : 'What happens next?'}</h3>
                            <ul className="mt-2 grid grid-cols-2 gap-1">
                                {options.map((id) => (
                                    <li key={id} data-stock={getToolGroup(id).stock}>
                                        <button type="button" onClick={() => add(id)} className="glyph-host flex w-full items-center gap-2.5 rounded-md p-2 text-left hover:bg-band"><ToolGlyph id={id} className="h-8 w-10 shrink-0" />{TOOLS[id].name}</button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {!empty && (
                        <div className="mt-6 space-y-3">
                            <TextField label="Name" value={name} onChange={setName} placeholder="For example: Monthly invoices" />
                            <Button look="secondary" className="w-full" onClick={save}>{current ? 'Save changes' : 'Save on this device'}</Button>
                        </div>
                    )}
                </section>

                <section aria-labelledby="files" className="min-w-0">
                    <h2 id="files" className="type-title text-3xl">Files</h2>
                    <div {...getRootProps()} data-stock={getToolGroup(first.id).stock} className="mt-4 outline-none">
                        <input {...getInputProps()} aria-label={`Choose ${tool.inputNoun}`} />
                        {files.length === 0
                            ? <DropSheet tool={empty ? { ...tool, inputNoun: 'files' } : tool} onOpen={actions.open} isDragActive={isDragActive} buttonRef={chooseButton} />
                            : (
                                <div className="bg-band p-4">
                                    <div className="mb-3 flex items-center gap-2 text-on-band">
                                        <p ref={fileCount} tabIndex={-1} className="mr-auto outline-none">{count(files.length, 'file')}</p>
                                        {/* On wide screens the cards end with a tile for this. */}
                                        <Button look="quiet" size="sm" className="text-on-band sm:hidden" onClick={actions.open}>Add more</Button>
                                        <Button look="quiet" size="sm" className="text-on-band" onClick={actions.clear}>Remove all</Button>
                                    </div>
                                    <FileGrid files={files} actions={actions} canSort canAdd noteOf={(file) => (unfit.includes(file) ? `${first.name} cannot open this file.` : null)} />
                                </div>
                            )}
                    </div>
                    <div className="mt-5">
                        {state.phase === 'failed' && <p role="alert" className="mb-3 break-words rounded-md bg-danger-soft p-3 text-danger">{state.message}</p>}
                        <Button ref={runButton} size="lg" className="w-full" disabled={problem !== null} onClick={run} aria-describedby="workflow-hint">Run the workflow</Button>
                        <p id="workflow-hint" className="mt-2 min-h-6 text-center text-ink-soft" aria-live="polite">{problem}</p>
                    </div>
                </section>
            </div>
        </div>
    );
};

export default WorkflowClient;
