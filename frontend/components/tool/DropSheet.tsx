'use client';

import type { ReactNode, Ref } from 'react';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import Button from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ToolDefinition } from '@/types/tool';

const PLACE: Record<ToolDefinition['runsOn'], string> = {
    device: 'Your files stay on this device.',
    'server-url': 'Only the web address is sent, never a file.',
    'device-or-cloud': 'Runs on this device when your browser can. We ask before any text is sent.',
};

/** The empty sheet a tool starts with. */
const DropSheet = ({ tool, onOpen, isDragActive, buttonRef, children }: { tool: ToolDefinition; onOpen: () => void; isDragActive: boolean; buttonRef?: Ref<HTMLButtonElement>; children?: ReactNode }) => (
    <div
        className={cn('sheet-fold flex min-h-80 flex-col items-center justify-center gap-5 bg-sheet px-6 py-12 text-center text-ink transition-transform', isDragActive && 'scale-[1.015]')}
        style={{ ['--fold' as string]: '44px' }}
    >
        <ToolGlyph id={tool.id} className="h-24 w-32" loop={isDragActive} />
        <Button ref={buttonRef} size="lg" onClick={onOpen}>
            {tool.maxFiles === 1 ? `Choose ${/^[aeiou]/i.test(tool.inputNoun) ? 'an' : 'a'} ${tool.inputNoun.replace(/s$/, '')}` : `Choose ${tool.inputNoun}`}
        </Button>
        <p className={cn(!isDragActive && 'pointer-coarse:hidden')}>{isDragActive ? 'Let go to add them' : `or drop ${tool.maxFiles === 1 ? 'it' : 'them'} anywhere on this page`}</p>
        {children}
        <p className="text-ink-soft">{PLACE[tool.runsOn]}</p>
    </div>
);

export default DropSheet;
