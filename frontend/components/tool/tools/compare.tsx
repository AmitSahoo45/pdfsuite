'use client';

import { ArrowLeftRight, ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import Button from '@/components/ui/button';
import { Toggle } from '@/components/ui/controls';
import { TOOLS } from '@/constants/tools';
import { usePageSizes, usePdfDocument } from '@/hook/usePdfDocument';
import { count } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ChangeBox, CompareDetails } from '@/service/operations/compare';
import * as o from '@/service/operations/options';
import type { PanelProps, StageProps, ToolFile, ToolUi } from '@/types/workspace';

import FileGrid from '../FileGrid';
import { useWidth } from '../PageBoard';
import PageCanvas from '../PageCanvas';
import ToolWorkspace from '../ToolWorkspace';

const Stage = ({ files, actions }: StageProps<o.CompareOptions>) => (
    <div>
        <FileGrid files={files} actions={actions} canSort canAdd={files.length < 2} />
        {files.length === 2 && (
            <div className="mt-4 flex flex-wrap items-center gap-3 text-on-band">
                <p>The first file is the old version, the second the new one.</p>
                <Button look="quiet" size="sm" className="text-on-band" onClick={() => actions.move(0, 1)}><ArrowLeftRight className="size-4.5" aria-hidden="true" />Swap</Button>
            </div>
        )}
    </div>
);

const Panel = ({ options, onChange }: PanelProps<o.CompareOptions>) => (
    <>
        <Toggle label="Compare pictures and layout too" hint="Finds changed images, lines and colours." checked={options.visual} onChange={(visual) => onChange({ visual })} />
        <Toggle label="Ignore capital letters" checked={options.ignoreCase} onChange={(ignoreCase) => onChange({ ignoreCase })} />
        <Toggle label="Ignore punctuation" checked={options.ignorePunctuation} onChange={(ignorePunctuation) => onChange({ ignorePunctuation })} />
    </>
);

interface Mark extends ChangeBox { id: string; look: string }

const Side = ({ file, title, marks, active, target }: { file: ToolFile; title: string; marks: Mark[]; active: string; target: { page: number; y: number; step: number } }) => {
    const { doc } = usePdfDocument(file.blob);
    const sizes = usePageSizes(doc);
    const { ref, node, width } = useWidth<HTMLDivElement>();
    useEffect(() => {
        const page = node?.querySelectorAll<HTMLElement>('[data-page]')[target.page];
        if (node && page) node.scrollTo({ top: page.offsetTop + (target.y * page.offsetHeight) - (node.clientHeight / 3), behavior: 'smooth' });
    }, [node, sizes.length, target]);
    return (
        <section className="min-w-0">
            <h3 className="mb-2 truncate font-semibold" title={file.name}>{title}: {file.name}</h3>
            <div ref={ref} tabIndex={0} aria-label={title} className="relative h-[70dvh] space-y-2 overflow-y-auto bg-rule p-2">
                {sizes.map((size, page) => (
                    <div key={page} data-page={page} className="relative bg-white" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
                        {width > 0 && <PageCanvas doc={doc} index={page} width={width} className="size-full" />}
                        {marks.filter((mark) => mark.page === page).map((mark, index) => (
                            <span key={index} className={cn('absolute mix-blend-multiply', mark.look, mark.id === active && 'outline-3 outline-offset-1 outline-[#1f49ff]')} style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%`, width: `${mark.width * 100}%`, height: `${mark.height * 100}%` }} />
                        ))}
                    </div>
                ))}
            </div>
        </section>
    );
};

const LOOKS = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const;

const Details = ({ details, files }: { details: unknown; files: ToolFile[] }) => {
    const { changes, visual } = details as CompareDetails;
    const entries = [
        ...changes.map((entry) => ({ id: `text-${entry.id}`, kind: LOOKS[entry.kind], before: entry.before, after: entry.after, beforeAt: { page: entry.beforePage, y: entry.beforeBoxes[0]?.y ?? 0 }, afterAt: { page: entry.afterPage, y: entry.afterBoxes[0]?.y ?? 0 } })),
        ...visual.map((entry) => ({ id: `look-${entry.page}`, kind: `Page ${entry.page + 1} looks different`, before: '', after: '', beforeAt: { page: entry.page, y: entry.boxes[0]?.y ?? 0 }, afterAt: { page: entry.page, y: entry.boxes[0]?.y ?? 0 } })),
    ];
    const [at, setAt] = useState(0);
    const [step, setStep] = useState(0);
    const list = useRef<HTMLOListElement>(null);
    const [targets, setTargets] = useState({ before: { page: 0, y: 0, step: 0 }, after: { page: 0, y: 0, step: 0 } });
    if (entries.length === 0) return <section className="bg-ok-soft p-6 text-ok"><h2 className="type-title text-2xl">No differences were found</h2><p className="mt-1">The text{visual ? ' and the look of the pages' : ''} is the same in both files.</p></section>;

    const goTo = (index: number) => {
        const next = (index + entries.length) % entries.length;
        setAt(next);
        setStep(step + 1);
        setTargets({ before: { ...entries[next].beforeAt, step }, after: { ...entries[next].afterAt, step } });
        list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
    };
    const marks = (side: 'before' | 'after'): Mark[] => [
        ...changes.flatMap((entry) => (side === 'before' ? entry.beforeBoxes : entry.afterBoxes).map((box) => ({ ...box, id: `text-${entry.id}`, look: side === 'before' ? 'bg-[#ffb3c1]' : 'bg-[#a5ecc4]' }))),
        ...visual.flatMap((entry) => entry.boxes.map((box) => ({ ...box, id: `look-${entry.page}`, look: 'border-2 border-dashed border-[#b46900]' }))),
    ];
    return (
        <section className="bg-sheet p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
                <h2 className="type-title mr-auto text-2xl">{count(entries.length, 'difference')}</h2>
                <Button look="secondary" size="sm" onClick={() => goTo(at - 1)}><ChevronUp className="size-4.5" aria-hidden="true" />Previous</Button>
                <Button look="secondary" size="sm" onClick={() => goTo(at + 1)}><ChevronDown className="size-4.5" aria-hidden="true" />Next</Button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
                <Side file={files[0]} title="Old" marks={marks('before')} active={entries[at].id} target={targets.before} />
                <Side file={files[1]} title="New" marks={marks('after')} active={entries[at].id} target={targets.after} />
            </div>
            <ol ref={list} className="mt-4 max-h-80 space-y-1 overflow-y-auto">
                {entries.map((entry, index) => (
                    <li key={entry.id} className="[contain-intrinsic-size:auto_4rem] [content-visibility:auto]">
                        <button type="button" onClick={() => goTo(index)} aria-current={index === at} className="block w-full rounded-md px-3 py-2 text-left hover:bg-well aria-[current=true]:bg-well aria-[current=true]:outline-2 aria-[current=true]:outline-action">
                            <span className="font-semibold">{entry.kind}</span>{!entry.id.startsWith('look') && <span className="text-ink-soft"> on page {(entry.after ? entry.afterAt.page : entry.beforeAt.page) + 1}</span>}
                            {entry.before && <del className="mt-0.5 line-clamp-2 break-words text-danger">{entry.before}</del>}
                            {entry.after && <ins className="mt-0.5 line-clamp-2 break-words text-ok no-underline">{entry.after}</ins>}
                        </button>
                    </li>
                ))}
            </ol>
        </section>
    );
};

const ui: ToolUi<o.CompareOptions> = { defaults: o.DEFAULT_COMPARE_OPTIONS, action: 'Compare PDFs', minFiles: 2, canSort: false, Stage, Panel, Details };

const Compare = () => <ToolWorkspace tool={TOOLS.compare} ui={ui} />;

export default Compare;
