'use client';

import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';

import { TOOLS } from '@/constants/tools';
import type { OperationId } from '@/types/operation';
import type { ToolId } from '@/types/tool';

import ToolWorkspace from './ToolWorkspace';

const SPECIAL: Partial<Record<ToolId, ComponentType>> = {
    organize: dynamic(() => import('./tools/organize')),
    crop: dynamic(() => import('./tools/crop')),
    edit: dynamic(() => import('./tools/edit')),
    sign: dynamic(() => import('./tools/sign')),
    forms: dynamic(() => import('./tools/forms')),
    'scan-to-pdf': dynamic(() => import('./tools/scan')),
    compare: dynamic(() => import('./tools/compare')),
    redact: dynamic(() => import('./tools/redact')),
    summarize: dynamic(() => import('./tools/summarize')),
    translate: dynamic(() => import('./tools/translate')),
    'html-to-pdf': dynamic(() => import('./tools/html'), { ssr: false, loading: () => <div className="min-h-[34rem] max-w-4xl bg-sheet" /> }),
};

// Next only names code in the page when its import() stands right here, so that the browser gets it without waiting for the page's own code.
const Simple = dynamic(() => import('./tools/simple').then(({ SIMPLE_UIS }) => {
    const SimpleTool = ({ id }: { id: ToolId }) => <ToolWorkspace tool={TOOLS[id]} ui={SIMPLE_UIS[id as OperationId]!} />;
    return SimpleTool;
}));

/** For the home page, which gets the screen that most tools share ahead of time. */
export const loadSimple = () => import('./tools/simple');

/** Loads only the code of the tool on this page. */
const ToolClient = ({ id }: { id: ToolId }) => {
    const Special = SPECIAL[id];
    return Special ? <Special /> : <Simple id={id} />;
};

export default ToolClient;
