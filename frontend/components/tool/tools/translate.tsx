'use client';

import { useEffect, useState } from 'react';

import { ChoiceList, SelectField } from '@/components/ui/controls';
import { TOOLS } from '@/constants/tools';
import { LANGUAGES, languageName } from '@/constants/languages';
import { canUse, translatorApi } from '@/lib/deviceAi';
import { guessLanguage } from '@/lib/guessLanguage';
import { runOperation } from '@/lib/runOperation';
import { startTranslator, translateInCloud, translateOnDevice, type Translated } from '@/service/aiService';
import { CLOUD_LIMIT, type TranslationOptions } from '@/types/ai';
import type { PanelProps, ToolUi } from '@/types/workspace';

import ToolWorkspace from '../ToolWorkspace';
import { CLOUD, EnginePicker, readDocumentText, type EngineOptions } from './engine';

interface Options extends EngineOptions {
    /** Empty until it was found out or chosen. */
    source: string;
    target: string;
    output: TranslationOptions['output'];
}

const choices = LANGUAGES.map(({ code, name }) => ({ value: code, label: name }));

const Panel = ({ options, onChange, files }: PanelProps<Options>) => {
    const [device, setDevice] = useState<boolean | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const file = files.find(({ status }) => status === 'ready');
    const { source, target } = options;

    // Once for each file. The panel comes back after a run, and then the choices of the visitor stay.
    const isNew = source === '';
    useEffect(() => {
        const own = navigator.language.split('-')[0];
        if (isNew && LANGUAGES.some(({ code }) => code === own)) onChange({ target: own });
    }, [isNew, onChange]);
    const blob = file?.blob;
    const name = file?.name ?? '';
    useEffect(() => {
        if (!blob || !isNew) return;
        let gone = false;
        readDocumentText({ name, blob }).then(({ segments }) => {
            if (gone) return;
            const guess = guessLanguage(segments.map(({ text }) => text).join('\n'));
            const own = navigator.language.split('-')[0];
            onChange({ source: guess ?? 'en', ...(guess && guess === own ? { target: guess === 'en' ? 'hi' : 'en' } : {}) });
        }).catch((error: Error) => { if (!gone) setProblem(error.message); });
        return () => { gone = true; };
    }, [blob, isNew, name, onChange]);
    useEffect(() => {
        if (!source) return;
        let gone = false;
        setDevice(null);
        void canUse(translatorApi(), { sourceLanguage: source, targetLanguage: target }).then((can) => { if (!gone) setDevice(can && source !== target); });
        return () => { gone = true; };
    }, [source, target]);

    if (problem) return <p role="alert" className="text-danger">{problem}</p>;
    return (
        <>
            <SelectField label="From" value={source} onChange={(value) => onChange({ source: value })} options={source ? choices : [{ value: '', label: 'Reading the document' }, ...choices]} hint="Found out from the text. Change it if it is wrong." />
            <SelectField label="To" value={target} onChange={(value) => onChange({ target: value })} options={choices} />
            <ChoiceList
                label="What do you want back?" value={options.output} onChange={(output) => onChange({ output })}
                options={[{ value: 'pdf', label: 'Translated PDF', hint: 'Same layout, new text.' }, { value: 'both', label: 'Both languages', hint: 'Each page, followed by its translation.' }, { value: 'word', label: 'Word file', hint: 'To correct the translation.' }]}
            />
            <EnginePicker
                options={options} onChange={onChange} device={device} limit={CLOUD_LIMIT.translate}
                download="The first time, your browser downloads the two languages."
                needs="Chrome and Edge on computers can, for many pairs of languages."
            />
        </>
    );
};

const ui: ToolUi<Options> = {
    defaults: { engine: undefined, source: '', target: 'en', output: 'pdf' },
    action: (_files, { engine }) => (engine === 'cloud' ? 'Send the text and translate' : 'Translate PDF'),
    problem: (_files, { engine, source, target }) => {
        if (!source) return 'Reading the document.';
        if (source === target) return 'The document is already in this language.';
        return engine === undefined ? 'Checking this browser.' : engine === null ? (CLOUD ? 'Choose where the AI should run.' : 'This browser cannot translate this pair of languages.') : null;
    },
    Panel,
    run: async ([file], { engine, source, target, output }, context) => {
        // The model starts first: the browser only allows it right after a click.
        const translator = engine === 'device' ? await startTranslator(source, target, context) : null;
        let done: Translated;
        try {
            const text = await readDocumentText(file);
            done = translator ? await translateOnDevice(translator, text, context) : await translateInCloud(target, text, context);
        } finally {
            translator?.destroy?.();
        }
        const result = await runOperation('write-translation', [file], { texts: done.texts, target, output } satisfies TranslationOptions, context);
        const warnings = [
            ...(done.cutAt ? [`This document is very long. From page ${done.cutAt} on it was not translated. Split it and translate the rest separately.`] : []),
            ...(done.stopped ? [`The cloud stopped before the end: ${done.stopped}`] : []),
            ...(done.missing > 0 ? [`${done.missing} ${done.missing === 1 ? 'piece' : 'pieces'} of text could not be translated and stayed as they were.`] : []),
            'An AI made this translation. Have a person check anything that matters.',
        ];
        return { ...result, warnings, facts: [{ label: 'Language', value: `${languageName(source)} to ${languageName(target)}` }, { label: 'Translated', value: engine === 'device' ? 'on this device' : 'in the cloud' }] };
    },
};

const Translate = () => <ToolWorkspace tool={TOOLS.translate} ui={ui} />;

export default Translate;
