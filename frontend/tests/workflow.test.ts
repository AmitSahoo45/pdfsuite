import { describe, expect, it } from 'vitest';

import { WORKFLOW_PRESETS } from '@/constants/workflows';
import { forSaving, orderProblem, runWorkflow, toolsAfter, type WorkflowTool } from '@/lib/workflow';
import type { OperationFile, OperationResult } from '@/types/operation';

const steps = (...ids: WorkflowTool[]) => ids.map((id) => ({ id, options: {} }));
const file = (name: string): OperationFile => ({ name, blob: new Blob(['x']) });
const quiet = { onProgress: () => { } };

describe('order of steps', () => {
    it('lets only fitting tools follow', () => {
        expect(toolsAfter(steps('pdf-to-jpg'))).toEqual(['jpg-to-pdf']);
        expect(toolsAfter(steps('protect'))).toEqual([]);
        expect(toolsAfter([{ id: 'ocr', options: { output: 'text' } }])).toEqual([]);
        expect(toolsAfter(steps('word-to-pdf'))).toContain('merge');
    });

    it('says why a step is in the wrong place', () => {
        expect(orderProblem(steps('protect', 'compress'), 1)).toContain('last step');
        expect(orderProblem(steps('compress', 'word-to-pdf'), 1)).toContain('PDFs');
        expect(orderProblem(steps('merge', 'compress'), 1)).toBeNull();
    });

    it('has presets that fit together', () => {
        for (const preset of WORKFLOW_PRESETS)
            preset.steps.forEach((_, index) => expect(orderProblem(preset.steps.map(({ id, options }) => ({ id, options: options ?? {} })), index)).toBeNull());
    });
});

it('never saves passwords or pictures', () => {
    expect(forSaving({ password: 'a', repeat: 'a', ownerPassword: 'b', image: {}, imageUrl: 'blob:', allowPrint: true })).toEqual({ allowPrint: true });
});

describe('runWorkflow', () => {
    const calls: { id: string; names: string[] }[] = [];
    const fake = async (id: string, files: OperationFile[]): Promise<OperationResult> => {
        calls.push({ id, names: files.map(({ name }) => name) });
        const make = (filename: string) => ({ filename, mimeType: 'application/pdf', bytes: new Uint8Array([1]) });
        if (id === 'merge') return { outputs: [make('joined.pdf')] };
        return { outputs: files.map(({ name }) => make(name.replace('.pdf', `-${id}.pdf`))), warnings: ['same'], facts: [{ label: id, value: '1' }] };
    };

    it('hands the files on with short names', async () => {
        calls.length = 0;
        const result = await runWorkflow(steps('compress', 'merge', 'watermark', 'rotate'), [file('a.pdf'), file('b.pdf')], quiet, fake);
        expect(calls.map(({ names }) => names)).toEqual([['a.pdf', 'b.pdf'], ['a.pdf', 'b.pdf'], ['joined.pdf'], ['joined.pdf']]);
        expect(result.outputs.map(({ filename }) => filename)).toEqual(['joined-rotate.pdf']);
        expect(result.warnings).toEqual(['same']);
    });

    it('splits many files into batches a tool can take, but joins all of them', async () => {
        calls.length = 0;
        await runWorkflow(steps('compress', 'merge'), Array.from({ length: 60 }, (_, index) => file(`${index}.pdf`)), quiet, fake);
        expect(calls.map(({ id, names }) => [id, names.length])).toEqual([['compress', 20], ['compress', 20], ['compress', 20], ['merge', 60]]);
    });

    it('says which step failed', async () => {
        await expect(runWorkflow(steps('merge', 'ocr'), [file('a.pdf')], quiet, async (id, files) => { if (id === 'ocr') throw new Error('No text.'); return fake(id, files); })).rejects.toThrow('Step 2, OCR PDF, stopped. No text.');
    });
});
