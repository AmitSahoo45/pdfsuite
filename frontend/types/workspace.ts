import type { ComponentType } from 'react';

import type { OperationContext, OperationFile, OperationResult } from './operation';

export type ToolFileStatus = 'reading' | 'ready' | 'locked' | 'broken';

export interface ToolFile {
    id: string;
    name: string;
    /** The file the tool works on. After a password was typed, this is the opened copy. */
    blob: File;
    size: number;
    status: ToolFileStatus;
    /** Known for PDFs. */
    pages: number | null;
    /** Address of a small picture of the first page, when there is one. */
    preview: string | null;
    /** Turn added on the card, in degrees. */
    rotation: number;
    password: string;
    problem?: string;
    /** Pages may still be saved from it. Not set in Repair PDF, which does just that. */
    mayRepair?: boolean;
}

export interface FileActions {
    add: (files: File[]) => void;
    remove: (id: string) => void;
    move: (from: number, to: number) => void;
    rotate: (id: string) => void;
    sort: () => void;
    clear: () => void;
    open: () => void;
    /** Gives what went wrong, or null when the file is open. */
    unlock: (id: string, password: string) => Promise<string | null>;
    /** False when it did not work. The card then says why. */
    repair: (id: string) => Promise<boolean>;
    setPassword: (id: string, password: string) => void;
}

export interface PanelProps<Options> {
    options: Options;
    onChange: (patch: Partial<Options>) => void;
    files: ToolFile[];
}

export interface StageProps<Options> extends PanelProps<Options> {
    actions: FileActions;
}

/** What makes a tool's page different from the others. */
export interface ToolUi<Options> {
    defaults: Options;
    /** Text of the main button. */
    action: string | ((files: ToolFile[], options: Options) => string);
    /** Why the tool cannot run yet, or null when it can. */
    problem?: (files: ToolFile[], options: Options) => string | null;
    Panel?: ComponentType<PanelProps<Options>>;
    /** Replaces the grid of file cards. */
    Stage?: ComponentType<StageProps<Options>>;
    minFiles?: number;
    /** The tool itself handles files with a password. */
    keepsLocked?: boolean;
    /** Cards can be turned. */
    canRotate?: boolean;
    /** Order matters. */
    canSort?: boolean;
    /** Editors use the full width of the window. */
    wide?: boolean;
    /** Last changes before a run, such as passwords by file index. */
    prepare?: (options: Options, files: ToolFile[]) => object | Promise<object>;
    /** Replaces the usual run in the worker, for tools that also use an AI. */
    run?: (files: OperationFile[], options: Options, context: OperationContext) => Promise<OperationResult>;
    /** More ways to add files, on the empty sheet. */
    Start?: ComponentType<{ add: (files: File[]) => void }>;
    /** Shown above the files that were made. */
    Details?: ComponentType<{ details: unknown; files: ToolFile[] }>;
    /** The details are the result; the files only hold a copy. */
    detailsFirst?: boolean;
}
