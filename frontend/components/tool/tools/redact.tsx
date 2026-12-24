'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import Button from '@/components/ui/button';
import { ColorField, TextArea, Toggle } from '@/components/ui/controls';
import { TOOLS } from '@/constants/tools';
import { usePageSizes, usePdfDocument } from '@/hook/usePdfDocument';
import { PATTERNS, findText, type PatternId, type TextMatch } from '@/lib/findText';
import { count } from '@/lib/format';
import { uuid } from '@/lib/utils';
import * as o from '@/service/operations/options';
import type { PanelProps, StageProps, ToolUi } from '@/types/workspace';

import BoxLayer, { type Box } from '../BoxLayer';
import FileGrid from '../FileGrid';
import { LargePage, PageSwitch } from '../PageBoard';
import ToolWorkspace from '../ToolWorkspace';

interface Options extends Omit<o.RedactOptions, 'areas' | 'terms'> {
    boxes: (Box & { page: number })[];
    search: string;
    /** Places the search found, or null while it looks. */
    matches: TextMatch[] | null;
}

/** Nothing is painted over a comment. It is taken out of the file. */
const toCover = (matches: TextMatch[] | null) => (matches ?? []).filter(({ comment }) => !comment);
const inComments = (matches: TextMatch[] | null) => (matches ?? []).length - toCover(matches).length;

const termsOf = (search: string) => search.split('\n').map((line) => line.trim()).filter(Boolean);

const Stage = ({ files, options, onChange, actions }: StageProps<Options>) => {
    const [file] = files;
    const { doc } = usePdfDocument(file.status === 'ready' ? file.blob : null);
    const sizes = usePageSizes(doc);
    const [page, setPage] = useState(0);
    const [selected, setSelected] = useState<string | null>(null);
    const { search, patterns, matchCase, wholeWords } = options;
    const patternKey = patterns.join(',');
    const looking = termsOf(search).length + patterns.length > 0;
    const { doc: reader, failed } = usePdfDocument(looking && file.status === 'ready' ? file.blob : null, true);

    useEffect(() => {
        if (!looking || failed) { onChange({ matches: [] }); return; }
        onChange({ matches: null });
        if (!reader) return;
        const terms = termsOf(search);
        const chosen = patternKey ? patternKey.split(',') as PatternId[] : [];
        let gone = false;
        const timer = setTimeout(async () => {
            const matches = await findText(reader, { terms, patterns: chosen, matchCase, wholeWords }, () => gone).catch(() => []);
            if (!gone) onChange({ matches });
        }, 350);
        return () => { gone = true; clearTimeout(timer); };
    }, [failed, looking, matchCase, onChange, patternKey, reader, search, wholeWords]);

    // Jumps to the first place found, but only for a new search.
    const lastJump = useRef('');
    useEffect(() => {
        const key = `${search}|${patternKey}`;
        if (!options.matches?.length || lastJump.current === key) return;
        lastJump.current = key;
        setPage(options.matches[0].page);
    }, [options.matches, patternKey, search]);

    const pages = useMemo(() => {
        const places = new Map<number, number>();
        for (const place of [...options.boxes, ...toCover(options.matches)]) places.set(place.page, (places.get(place.page) ?? 0) + 1);
        return [...places].sort(([a], [b]) => a - b);
    }, [options.boxes, options.matches]);

    if (file.status !== 'ready') return <FileGrid files={files} actions={actions} canAdd={false} />;
    const change = (id: string, frame: Partial<Box>) => onChange({ boxes: options.boxes.map((box) => (box.id === id ? { ...box, ...frame } : box)) });
    const remove = (id: string) => { onChange({ boxes: options.boxes.filter((box) => box.id !== id) }); setSelected(null); };
    return (
        <div>
            <PageSwitch page={page} total={doc?.numPages ?? file.pages ?? 1} onPage={(next) => { setPage(next); setSelected(null); }}>
                {selected && <Button look="quiet" size="sm" className="text-on-band" onClick={() => remove(selected)}>Remove box</Button>}
                <Button look="quiet" size="sm" className="text-on-band" onClick={() => onChange({ boxes: [...options.boxes, { id: uuid(), page, x: 0, y: 0, width: 1, height: 1 }] })}>Cover the page</Button>
                {options.boxes.length > 0 && <Button look="quiet" size="sm" className="text-on-band" onClick={() => onChange({ boxes: [] })}>Clear boxes</Button>}
            </PageSwitch>
            <p className="mb-3 text-on-band">Drag over what has to go, or let the search find it.</p>
            <LargePage doc={doc} page={page} size={sizes[page]}>
                {toCover(options.matches).filter((match) => match.page === page).map((match, index) => (
                    <span key={index} title={match.text} className="absolute opacity-80 outline-2 outline-[#b8102f]" style={{ background: options.color, left: `${match.x * 100}%`, top: `${match.y * 100}%`, width: `${match.width * 100}%`, height: `${match.height * 100}%` }} />
                ))}
                <BoxLayer
                    boxes={options.boxes.filter((box) => box.page === page).map((box) => ({ ...box, color: options.color }))} selected={selected} onSelect={setSelected} onChange={change} onRemove={remove} label={() => 'Box to black out'} least={0.004}
                    onDraw={(frame) => { if (frame.width > 0) { const id = uuid(); onChange({ boxes: [...options.boxes, { id, page, ...frame }] }); setSelected(id); } }}
                >
                    {(box) => <span className="pointer-events-none absolute inset-0 opacity-85" style={{ background: box.color }} />}
                </BoxLayer>
            </LargePage>
            {pages.length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-1.5 text-on-band" aria-label="Pages with something to redact">
                    <span className="mr-1">Pages with boxes:</span>
                    {pages.slice(0, 60).map(([index, places]) => (
                        <button key={index} type="button" onClick={() => setPage(index)} aria-current={index === page} className="min-h-9 rounded-md bg-sheet px-2.5 text-ink aria-[current=true]:bg-action aria-[current=true]:text-on-action" title={count(places, 'place')}>{index + 1}</button>
                    ))}
                </div>
            )}
        </div>
    );
};

const Panel = ({ options, onChange }: PanelProps<Options>) => (
    <>
        <TextArea label="Find and cover text" rows={3} placeholder={'A name or a number\nOne per line'} hint="Looks in form answers, links and comments too." value={options.search} onChange={(search) => onChange({ search })} />
        <fieldset>
            <legend className="mb-1 font-semibold">Find by kind</legend>
            {(Object.keys(PATTERNS) as PatternId[]).map((id) => (
                <Toggle key={id} label={PATTERNS[id].label} checked={options.patterns.includes(id)} onChange={(on) => onChange({ patterns: on ? [...options.patterns, id] : options.patterns.filter((item) => item !== id) })} />
            ))}
        </fieldset>
        <p aria-live="polite" className="font-semibold">
            {options.matches === null ? 'Looking through the pages' : `${count(options.boxes.length + toCover(options.matches).length, 'place')} marked`}
            {inComments(options.matches) > 0 && `, ${count(inComments(options.matches), 'comment')} to remove`}
        </p>
        <Toggle label="Same capitals only" checked={options.matchCase} onChange={(matchCase) => onChange({ matchCase })} />
        <Toggle label="Whole words only" checked={options.wholeWords} onChange={(wholeWords) => onChange({ wholeWords })} />
        <Toggle label="Remove hidden data too" hint="Title, author, comments and attached files." checked={options.cleanHidden} onChange={(cleanHidden) => onChange({ cleanHidden })} />
        <ColorField label="Colour of the boxes" value={options.color} presets={['#000000', '#ffffff', '#5a5a5a']} onChange={(color) => onChange({ color })} />
        <p className="text-[0.95rem] text-ink-soft">What is under a box is destroyed, not covered. Pages with boxes are saved as pictures; the rest of their text stays searchable. Check the result before you share it.</p>
    </>
);

const { areas: _areas, terms: _terms, ...plain } = o.DEFAULT_REDACT_OPTIONS;

const ui: ToolUi<Options> = {
    defaults: { ...plain, boxes: [], search: '', matches: [] },
    action: 'Redact PDF',
    problem: (_files, { boxes, matches }) => (matches === null ? 'Looking through the pages.' : boxes.length + matches.length === 0 ? 'Draw a box or search for text.' : null),
    prepare: ({ boxes, search, matches: _matches, ...options }): o.RedactOptions => ({ ...options, terms: termsOf(search), areas: { 0: boxes.map(({ page, x, y, width, height }) => ({ page, x, y, width, height })) } }),
    Stage, Panel,
};

const Redact = () => <ToolWorkspace tool={TOOLS.redact} ui={ui} />;

export default Redact;
