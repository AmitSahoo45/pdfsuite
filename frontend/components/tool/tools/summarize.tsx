'use client';

import { Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';

import Button from '@/components/ui/button';
import { Segmented, SelectField } from '@/components/ui/controls';
import { LANGUAGES } from '@/constants/languages';
import { TOOLS } from '@/constants/tools';
import { usePageSizes, usePdfDocument } from '@/hook/usePdfDocument';
import { SUMMARY_LANGUAGES, canUse, summarizerApi } from '@/lib/deviceAi';
import { guessLanguage } from '@/lib/guessLanguage';
import { startSummarizers, summarizeInCloud, summarizeOnDevice } from '@/service/aiService';
import { CLOUD_LIMIT, type Summary, type SummaryLength } from '@/types/ai';
import type { PanelProps, ToolFile, ToolUi } from '@/types/workspace';

import { useWidth } from '../PageBoard';
import PageCanvas from '../PageCanvas';
import ToolWorkspace from '../ToolWorkspace';
import { CLOUD, EnginePicker, readDocumentText, type EngineOptions } from './engine';

interface Options extends EngineOptions {
    source: string | null;
    length: SummaryLength;
    /** A language code, or `same` for the language of the document. */
    language: string;
}

const Panel = ({ options, onChange, files }: PanelProps<Options>) => {
    const [device, setDevice] = useState<boolean | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const file = files.find(({ status }) => status === 'ready');
    const blob = file?.blob;
    const name = file?.name ?? '';
    const { language } = options;
    useEffect(() => {
        if (!blob) return;
        let gone = false;
        setDevice(null);
        readDocumentText({ name, blob }).then(async ({ segments }) => {
            const source = guessLanguage(segments.map(({ text }) => text).join('\n'));
            const output = language === 'same' ? source : language;
            const known = source !== null && output !== null && SUMMARY_LANGUAGES.includes(source) && SUMMARY_LANGUAGES.includes(output);
            const can = known && await canUse(summarizerApi(), { type: 'key-points', format: 'plain-text', length: 'medium', expectedInputLanguages: [source], outputLanguage: output });
            if (gone) return;
            onChange({ source });
            setDevice(can);
        }).catch((error: Error) => { if (!gone) setProblem(error.message); });
        return () => { gone = true; };
    }, [blob, language, name, onChange]);

    if (problem) return <p role="alert" className="text-danger">{problem}</p>;
    return (
        <>
            <Segmented label="Length" value={options.length} onChange={(length) => onChange({ length })} options={[{ value: 'short', label: 'Short' }, { value: 'medium', label: 'Medium' }, { value: 'long', label: 'Detailed' }]} />
            <SelectField label="Write the summary in" value={language} onChange={(value) => onChange({ language: value })} options={[{ value: 'same', label: 'Language of the document' }, ...LANGUAGES.map(({ code, name: label }) => ({ value: code, label }))]} />
            <EnginePicker
                options={options} onChange={onChange} device={device} limit={CLOUD_LIMIT.summarize}
                download="The first time, your browser downloads its AI model of several GB."
                needs="Chrome and Edge can, on computers with 16 GB of memory and 22 GB of free disk space, in English, Spanish, German, French and Japanese."
            />
        </>
    );
};

const pageLabel = (pages: number[]): string => (pages.length === 1 ? `Page ${pages[0]}` : pages.length > 2 && pages[pages.length - 1] - pages[0] === pages.length - 1 ? `Pages ${pages[0]} to ${pages[pages.length - 1]}` : `Pages ${pages.join(', ')}`);

export const summaryText = ({ overview, points }: Summary): string => `${overview}\n\n${points.map(({ text, pages }) => `- ${text}${pages.length > 0 ? ` (${pageLabel(pages).toLowerCase()})` : ''}`).join('\n')}\n`;

const Details = ({ details, files }: { details: unknown; files: ToolFile[] }) => {
    const summary = details as Summary;
    const [page, setPage] = useState(() => summary.points.find(({ pages }) => pages.length > 0)?.pages[0] ?? 1);
    const { doc } = usePdfDocument(files[0]?.blob ?? null);
    const size = usePageSizes(doc)[page - 1];
    const { ref, width } = useWidth<HTMLDivElement>();
    const copy = () => navigator.clipboard.writeText(summaryText(summary)).then(() => toast.success('Summary copied'), () => toast.error('The browser did not allow copying.'));
    return (
        <section className="grid gap-8 bg-sheet p-5 sm:p-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
            <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                    <h2 className="type-title mr-auto text-3xl">Summary</h2>
                    <Button look="secondary" size="sm" onClick={copy}><Copy className="size-4.5" aria-hidden="true" />Copy</Button>
                </div>
                <p dir="auto" className="mt-4 max-w-[42rem] text-lg leading-relaxed">{summary.overview}</p>
                <ul className="mt-6 max-w-[42rem] space-y-4">
                    {summary.points.map((point, index) => (
                        <li key={index} dir="auto">
                            <p>{point.text}</p>
                            {point.pages.length > 0 && (
                                <button type="button" aria-pressed={point.pages.includes(page)} onClick={() => setPage(point.pages[(point.pages.indexOf(page) + 1) % point.pages.length])} className="mt-0.5 rounded-sm text-[0.95rem] text-ink-soft underline underline-offset-4 hover:text-ink aria-pressed:font-semibold aria-pressed:text-ink">
                                    {pageLabel(point.pages)}
                                </button>
                            )}
                        </li>
                    ))}
                </ul>
            </div>
            <div className="min-w-0 xl:sticky xl:top-20 xl:self-start">
                <h3 className="mb-2 font-semibold">Page {page}</h3>
                <div ref={ref} className="bg-white" style={size ? { aspectRatio: `${size.width} / ${size.height}` } : { minHeight: '20rem' }}>
                    {width > 0 && size && <PageCanvas key={page} doc={doc} index={page - 1} width={width} className="size-full" label={`Page ${page} of the document`} />}
                </div>
            </div>
        </section>
    );
};

const ui: ToolUi<Options> = {
    defaults: { engine: undefined, source: null, length: 'medium', language: 'same' },
    action: (_files, { engine }) => (engine === 'cloud' ? 'Send the text and summarize' : 'Summarize PDF'),
    problem: (_files, { engine }) => (engine === undefined ? 'Checking this browser.' : engine === null ? (CLOUD ? 'Choose where the AI should run.' : 'This browser has no AI for this document.') : null),
    Panel,
    Details,
    detailsFirst: true,
    run: async ([file], { engine, source, length, language }, context) => {
        const text = await readDocumentText(file);
        let done: { summary: Summary; cutAt: number | null };
        if (engine === 'device') {
            const models = await startSummarizers(length, source, language, text.pageCount, context);
            try { done = await summarizeOnDevice(models, text, context); } finally { models.points.destroy?.(); models.overview.destroy?.(); }
        } else {
            done = await summarizeInCloud(length, language, text, context);
        }
        return {
            outputs: [{ filename: `${file.name.replace(/\.pdf$/i, '')}-summary.txt`, mimeType: 'text/plain', bytes: new TextEncoder().encode(`\ufeff${summaryText(done.summary)}`) }],
            details: done.summary,
            warnings: [
                ...(done.cutAt ? [`This document is very long. The summary covers it up to page ${done.cutAt - 1}.`] : []),
                'An AI wrote this summary. Check the pages before you rely on it.',
            ],
        };
    },
};

const Summarize = () => <ToolWorkspace tool={TOOLS.summarize} ui={ui} />;

export default Summarize;
