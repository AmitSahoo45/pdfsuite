import type { WorkflowTool } from '@/lib/workflow';

export interface WorkflowStep {
    id: WorkflowTool;
    /** Only what differs from the defaults of the tool. */
    options?: object;
}

export interface WorkflowPreset {
    id: string;
    name: string;
    text: string;
    steps: WorkflowStep[];
}

/** Ready made chains, also a start for one of your own. */
export const WORKFLOW_PRESETS: WorkflowPreset[] = [
    { id: 'mail', name: 'Ready to mail', text: 'Joins your files, numbers the pages and makes the result small.', steps: [{ id: 'merge' }, { id: 'page-numbers' }, { id: 'compress' }] },
    { id: 'archive-scans', name: 'Scans you can search', text: 'Turns photos into a PDF, reads the text and shrinks the file.', steps: [{ id: 'jpg-to-pdf', options: { pageSize: 'a4' } }, { id: 'ocr' }, { id: 'compress' }] },
    { id: 'confidential', name: 'Draft for one reader', text: 'Stamps every page and locks the file with a password.', steps: [{ id: 'watermark', options: { text: 'DRAFT' } }, { id: 'protect' }] },
];
