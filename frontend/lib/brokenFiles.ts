import type { ToolFile } from '@/types/workspace';

/** What to do about files that could not be read, or null when there are none. */
export const brokenProblem = (files: ToolFile[]): string | null => {
    const broken = files.filter(({ status }) => status === 'broken');
    if (broken.length === 0) return null;
    return `${broken.some(({ mayRepair }) => mayRepair) ? 'Repair or remove' : 'Remove'} the files that could not be read.`;
};
