import { TOOLS } from '@/constants/tools';
import type { WorkflowStep } from '@/constants/workflows';
import type { JobId, OperationContext, OperationFact, OperationFile, OperationOutput, OperationResult } from '@/types/operation';

/** What goes into a step and what comes out of it. */
export type Stuff = 'pdf' | 'image' | 'word' | 'powerpoint' | 'excel' | 'end';

export type WorkflowTool =
    | 'merge' | 'split' | 'rotate' | 'page-numbers' | 'watermark' | 'compress' | 'repair' | 'ocr' | 'protect'
    | 'pdf-to-jpg' | 'pdf-to-word' | 'pdf-to-powerpoint' | 'pdf-to-excel' | 'pdf-to-markdown' | 'pdf-to-pdfa'
    | 'jpg-to-pdf' | 'word-to-pdf' | 'powerpoint-to-pdf' | 'excel-to-pdf';

const TAKES: Partial<Record<WorkflowTool, Stuff>> = { 'jpg-to-pdf': 'image', 'word-to-pdf': 'word', 'powerpoint-to-pdf': 'powerpoint', 'excel-to-pdf': 'excel' };
const ENDS: WorkflowTool[] = ['protect', 'pdf-to-word', 'pdf-to-powerpoint', 'pdf-to-excel', 'pdf-to-markdown'];

export const WORKFLOW_TOOLS: WorkflowTool[] = [
    'merge', 'split', 'rotate', 'page-numbers', 'watermark', 'compress', 'repair', 'ocr',
    'jpg-to-pdf', 'word-to-pdf', 'excel-to-pdf', 'powerpoint-to-pdf',
    'pdf-to-jpg', 'pdf-to-word', 'pdf-to-excel', 'pdf-to-powerpoint', 'pdf-to-markdown', 'pdf-to-pdfa', 'protect',
];

export const takes = (id: WorkflowTool): Stuff => TAKES[id] ?? 'pdf';

export const gives = (id: WorkflowTool, options?: { output?: string }): Stuff => {
    if (ENDS.includes(id) || (id === 'ocr' && options?.output === 'text')) return 'end';
    return id === 'pdf-to-jpg' ? 'image' : 'pdf';
};

/** Tools that can follow what is there so far. */
export const toolsAfter = (steps: { id: WorkflowTool; options: object }[]): WorkflowTool[] => {
    const last = steps[steps.length - 1];
    if (!last) return WORKFLOW_TOOLS;
    const stuff = gives(last.id, last.options);
    return stuff === 'end' ? [] : WORKFLOW_TOOLS.filter((id) => takes(id) === stuff);
};

/** Why a step cannot stand where it is, or null. */
export const orderProblem = (steps: { id: WorkflowTool; options: object }[], index: number): string | null => {
    if (index === 0) return null;
    const before = steps[index - 1];
    const stuff = gives(before.id, before.options);
    const { name } = TOOLS[before.id];
    if (stuff === 'end') return `${name} has to be the last step.`;
    if (takes(steps[index].id) === stuff) return null;
    return `${name} gives ${stuff === 'image' ? 'images' : 'PDFs'}, but this step needs ${TOOLS[steps[index].id].inputNoun}.`;
};

/** Passwords are never saved, and pictures are too large to save. */
const PRIVATE = new Set(['password', 'ownerPassword', 'repeat', 'image', 'imageUrl']);

export const forSaving = (options: object): object => Object.fromEntries(Object.entries(options).filter(([key]) => !PRIVATE.has(key)));

const STORE = 'pdfsuite:workflows';

export interface SavedWorkflow {
    id: string;
    name: string;
    steps: WorkflowStep[];
}

const isSaved = (value: unknown): value is SavedWorkflow => {
    const { id, name, steps } = (value ?? {}) as SavedWorkflow;
    return typeof id === 'string' && typeof name === 'string' && Array.isArray(steps) && steps.length > 0
        && steps.every((step) => WORKFLOW_TOOLS.includes(step?.id as WorkflowTool) && (step.options === undefined || (typeof step.options === 'object' && step.options !== null)));
};

export const loadWorkflows = (): SavedWorkflow[] => {
    try {
        const list: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
        return Array.isArray(list) ? list.filter(isSaved) : [];
    } catch {
        return [];
    }
};

/** False when the browser refuses to keep it, for example in a private window. */
export const storeWorkflows = (list: SavedWorkflow[]): boolean => {
    try {
        localStorage.setItem(STORE, JSON.stringify(list));
        return true;
    } catch {
        return false;
    }
};

const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');
const JOINS: WorkflowTool[] = ['merge', 'jpg-to-pdf'];

type Runner = (id: JobId, files: OperationFile[], options: unknown, context: OperationContext) => Promise<OperationResult>;

/** Runs the steps one after another. What one step makes goes into the next. */
export const runWorkflow = async (steps: { id: WorkflowTool; options: object }[], files: OperationFile[], context: OperationContext, runner: Runner): Promise<OperationResult> => {
    const warnings: string[] = [];
    const facts: OperationFact[] = [];
    let current = files;
    let outputs: OperationOutput[] = [];
    for (const [index, { id, options }] of steps.entries()) {
        const { name, maxFiles } = TOOLS[id];
        const size = JOINS.includes(id) ? current.length : maxFiles;
        outputs = [];
        let stepFacts: OperationFact[] = [];
        for (let from = 0; from < current.length; from += size) {
            const batch = current.slice(from, from + size);
            let result: OperationResult;
            try {
                result = await runner(id, batch, options, {
                    signal: context.signal,
                    onProgress: ({ label, fraction }) => context.onProgress({
                        label: `Step ${index + 1} of ${steps.length}, ${name}: ${label}`,
                        fraction: (index + ((from + ((fraction ?? 0) * batch.length)) / current.length)) / steps.length,
                    }),
                });
            } catch (error) {
                if (error instanceof DOMException && error.name === 'AbortError') throw error;
                throw new Error(`Step ${index + 1}, ${name}, stopped. ${error instanceof Error ? error.message : ''}`.trim());
            }
            outputs.push(...result.outputs);
            warnings.push(...result.warnings ?? []);
            stepFacts = result.facts ?? [];
        }
        // Facts of a step that ran in several batches would only describe the last batch.
        if (current.length <= size) stepFacts.forEach((fact) => { if (!facts.some(({ label }) => label === fact.label)) facts.push(fact); });
        if (outputs.length === 0) throw new Error(`Step ${index + 1}, ${name}, made no files.`);
        const oneEach = outputs.length === current.length;
        // Names stay short: only the last step adds its own ending.
        current = outputs.map(({ filename, mimeType, bytes }, at) => ({
            name: oneEach ? `${stemOf(current[at].name)}${filename.slice(filename.lastIndexOf('.'))}` : filename,
            blob: new Blob([bytes as BlobPart], { type: mimeType }),
        }));
    }
    return { outputs, warnings: [...new Set(warnings)], facts };
};
