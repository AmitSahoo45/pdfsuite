'use client';

import { useEffect, useMemo, useState } from 'react';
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
import { useToolFiles } from '@/hook/useToolFiles';
import { isAccepted } from '@/lib/accepts';
import { useToolRun } from '@/hook/useToolRun';
import { count } from '@/lib/format';
import { takeHandoff } from '@/lib/handoff';
import { dropSpare, runOperation } from '@/lib/runOperation';
import { uuid } from '@/lib/utils';
import { warmTool } from '@/lib/warmUp';
import { whenIdle } from '@/lib/whenIdle';
import { forSaving, loadWorkflows, orderProblem, runWorkflow, storeWorkflows, toolsAfter, type SavedWorkflow, type WorkflowTool } from '@/lib/workflow';
import type { ToolDefinition } from '@/types/tool';

import StepCard, { type Step } from './StepCard';

const makeStep = ({ id, options }: WorkflowStep): Step => ({ key: uuid(), id, options: { ...SIMPLE_UIS[id]?.defaults, ...options } });

const Strip = ({ steps }: { steps: WorkflowStep[] }) => (
    <span className="flex">
        {steps.map(({ id }, index) => <span key={index} data-stock={getToolGroup(id).stock} className="flex min-w-0 flex-1 items-center justify-center bg-band py-3"><ToolGlyph id={id} className="h-11 w-full max-w-14" /></span>)}
    </span>
);

const WorkflowClient = () => {
    const [name, setName] = useState('');
    const [current, setCurrent] = useState<string | null>(null);
    const [steps, setSteps] = useState<Step[]>([]);
    const [saved, setSaved] = useState<SavedWorkflow[]>([]);
    const [open, setOpen] = useState<string | null>(null);
    const [picking, setPicking] = useState(true);
    const { state, start, cancel, reset } = useToolRun();

    const first = TOOLS[steps[0]?.id ?? 'merge'];
    /** The workflow as one tool: takes what its first step takes. */
    const tool = useMemo<ToolDefinition>(() => ({ ...first, name: 'This workflow', slug: 'workflow', maxFiles: 100, runsOn: 'device', next: [] }), [first]);
    const { files, actions, dropzone } = useToolFiles(tool);
    const { getRootProps, getInputProps, isDragActive } = dropzone;

    const load = (workflow: { id: string; name: string; steps: WorkflowStep[] }, own: boolean) => {
        setName(workflow.name);
        setCurrent(own ? workflow.id : null);
        setSteps(workflow.steps.map(makeStep));
        setOpen(null);
        setPicking(false);
    };

    useEffect(() => {
        const mine = loadWorkflows();
        setSaved(mine);
        const wanted = new URLSearchParams(window.location.search).get('start');
        const preset = WORKFLOW_PRESETS.find(({ id }) => id === wanted);
        const own = mine.find(({ id }) => id === wanted);
        if (preset) load(preset, false);
        else if (own) load(own, true);
        const handed = takeHandoff();
        if (handed.length > 0) actions.add(handed);
        // Only once: later the address and the storage follow the screen.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Files that the new first step cannot read would only fail later.
    useEffect(() => {
        files.filter((file) => !isAccepted(file.blob, tool.accept)).forEach((file) => actions.remove(file.id));
    }, [actions, files, tool.accept]);

    const busy = state.phase === 'running' || state.phase === 'done';
    useWorkspaceFlag(busy);
    const canWarm = !busy && steps.length > 0;
    useEffect(() => (canWarm ? whenIdle(() => warmTool(first)) : undefined), [canWarm, first]);
    useEffect(() => dropSpare, []);

    const problemOf = (step: Step, index: number) => {
        const ui = SIMPLE_UIS[step.id];
        return orderProblem(steps, index) ?? (ui?.problem?.(index === 0 ? files : [], step.options) ?? null);
    };
    const problems = steps.map(problemOf);
    const firstProblem = problems.findIndex((problem) => problem !== null);
    const problem = steps.length === 0 ? 'Add a step first.'
        : firstProblem >= 0 ? `Step ${firstProblem + 1}: ${problems[firstProblem]}`
            : files.length === 0 ? 'Add the files.'
                : files.some(({ status }) => status === 'reading') ? 'Reading the files.'
                    : files.some(({ status }) => status === 'broken') && steps[0].id !== 'repair' ? 'Remove the files that could not be read.'
                        : files.some(({ status }) => status === 'locked') ? 'Some files are still locked.' : null;

    const add = (id: WorkflowTool) => {
        const step = makeStep({ id });
        setSteps([...steps, step]);
        setOpen(SIMPLE_UIS[id]?.problem?.([], step.options) ? step.key : null);
        setPicking(false);
    };
    const move = (index: number, by: -1 | 1) => {
        const next = [...steps];
        [next[index], next[index + by]] = [next[index + by], next[index]];
        setSteps(next);
    };
    const save = () => {
        const id = current ?? uuid();
        const entry: SavedWorkflow = { id, name: name.trim() || steps.map((step) => TOOLS[step.id].name).join(', '), steps: steps.map((step) => ({ id: step.id, options: forSaving(step.options) })) };
        const next = saved.some((item) => item.id === id) ? saved.map((item) => (item.id === id ? entry : item)) : [...saved, entry];
        if (!storeWorkflows(next)) { toast.error('Your browser does not let this page save anything.'); return; }
        setSaved(next);
        setCurrent(id);
        setName(entry.name);
        toast.success('Workflow saved on this device. Passwords are not saved.');
    };
    const forget = (id: string) => {
        const next = saved.filter((item) => item.id !== id);
        storeWorkflows(next);
        setSaved(next);
        if (current === id) setCurrent(null);
    };
    const startEmpty = () => { setName(''); setCurrent(null); setSteps([]); setPicking(true); };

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
    const showPicker = picking || steps.length === 0;

    if (state.phase === 'running') {
        const at = Number(state.progress.label.match(/^Step (\d+)/)?.[1] ?? 1) - 1;
        return <RunningView id={steps[Math.min(at, steps.length - 1)].id} progress={state.progress} onCancel={cancel} />;
    }
    if (state.phase === 'done') return <ResultView tool={tool} run={state.run} onAgain={reset} onRestart={() => { actions.clear(); reset(); }} />;

    return (
        <div className="space-y-10">
            <section aria-label="Ready made and saved workflows">
                <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {WORKFLOW_PRESETS.map((preset) => (
                        <li key={preset.id}>
                            <button type="button" onClick={() => load(preset, false)} className="glyph-host block h-full w-full bg-sheet text-left hover:bg-well">
                                <Strip steps={preset.steps} />
                                <span className="block p-4"><span className="block font-semibold">{preset.name}</span><span className="mt-1 block text-[0.95rem] text-ink-soft">{preset.text}</span></span>
                            </button>
                        </li>
                    ))}
                    {saved.map((item) => (
                        <li key={item.id} className="flex flex-col bg-sheet">
                            <button type="button" onClick={() => load(item, true)} aria-current={current === item.id} className="glyph-host block w-full flex-1 text-left hover:bg-well">
                                <Strip steps={item.steps} />
                                <span className="block p-4 pb-1"><span className="block break-words font-semibold">{item.name}</span><span className="mt-1 block text-[0.95rem] text-ink-soft">Yours, {count(item.steps.length, 'step')}</span></span>
                            </button>
                            <Button look="quiet" size="sm" className="m-1 self-start" onClick={() => forget(item.id)} aria-label={`Delete ${item.name}`}>Delete</Button>
                        </li>
                    ))}
                </ul>
            </section>

            <div className="grid gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
                <section aria-labelledby="steps" className="min-w-0">
                    <div className="flex items-baseline justify-between">
                        <h2 id="steps" className="type-title text-3xl">Steps</h2>
                        {steps.length > 0 && <Button look="quiet" size="sm" onClick={startEmpty}>Start empty</Button>}
                    </div>
                    <ol className="mt-4 space-y-3">
                        {steps.map((step, index) => (
                            <StepCard
                                key={step.key} step={step} index={index} total={steps.length} files={index === 0 ? files : []} problem={problems[index]}
                                open={open === step.key} onToggle={() => setOpen(open === step.key ? null : step.key)}
                                onChange={(patch) => setSteps((all) => all.map((item) => (item.key === step.key ? { ...item, options: { ...item.options, ...patch } } : item)))}
                                onMove={(by) => move(index, by)} onRemove={() => setSteps(steps.filter(({ key }) => key !== step.key))}
                            />
                        ))}
                    </ol>
                    {options.length > 0 && !showPicker && <Button look="secondary" className="mt-3 w-full" onClick={() => setPicking(true)}>Add a step</Button>}
                    {options.length > 0 && showPicker && (
                        <div className="mt-3 bg-sheet p-4">
                            <h3 className="font-semibold">{steps.length === 0 ? 'What happens first?' : 'What happens next?'}</h3>
                            <ul className="mt-2 grid grid-cols-2 gap-1">
                                {options.map((id) => (
                                    <li key={id} data-stock={getToolGroup(id).stock}>
                                        <button type="button" onClick={() => add(id)} className="glyph-host flex w-full items-center gap-2.5 rounded-md p-2 text-left hover:bg-band"><ToolGlyph id={id} className="h-8 w-10 shrink-0" />{TOOLS[id].name}</button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {steps.length > 0 && (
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
                            ? <DropSheet tool={tool} onOpen={actions.open} isDragActive={isDragActive} />
                            : (
                                <div className="bg-band p-4">
                                    <div className="mb-3 flex items-center gap-2 text-on-band">
                                        <p className="mr-auto">{count(files.length, 'file')}</p>
                                        <Button look="quiet" size="sm" className="text-on-band" onClick={actions.open}>Add more</Button>
                                        <Button look="quiet" size="sm" className="text-on-band" onClick={actions.clear}>Remove all</Button>
                                    </div>
                                    <FileGrid files={files} actions={actions} canSort canAdd />
                                </div>
                            )}
                    </div>
                    <div className="mt-5">
                        {state.phase === 'failed' && <p role="alert" className="mb-3 break-words rounded-md bg-danger-soft p-3 text-danger">{state.message}</p>}
                        <Button size="lg" className="w-full" disabled={problem !== null} onClick={run} aria-describedby="workflow-hint">Run the workflow</Button>
                        <p id="workflow-hint" className="mt-2 min-h-6 text-center text-ink-soft" aria-live="polite">{problem}</p>
                    </div>
                </section>
            </div>
        </div>
    );
};

export default WorkflowClient;
