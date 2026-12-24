'use client';

import OverlayShape from '@/components/edit/OverlayShape';
import Button from '@/components/ui/button';
import { ChoiceList, ColorField, NumberField, PagesField, PositionGrid, Segmented, SelectField, Slider, TextField, Toggle, rangeProblem } from '@/components/ui/controls';
import { usePageSizes, usePdfDocument } from '@/hook/usePdfDocument';
import { focusWhenLost } from '@/lib/focusWhenLost';
import { count } from '@/lib/format';
import { pagesToRanges, rangesToPages } from '@/lib/pageRanges';
import { pageNumberOverlay, pageNumberText, watermarkOverlays } from '@/lib/marks';
import { readPicture } from '@/lib/pickPicture';
import * as o from '@/service/operations/options';
import type { RepairReport } from '@/service/operations/repair';
import type { OperationId } from '@/types/operation';
import type { PanelProps, StageProps, ToolFile, ToolUi } from '@/types/workspace';

import FileGrid from '../FileGrid';
import { PagePicker, pagesStage } from '../PagesStage';

const pagesOf = (files: ToolFile[]): number | null => (files.length === 1 ? files[0].pages : null);

const checkRanges = (files: ToolFile[], { ranges }: { ranges: string }) => (rangeProblem(ranges, pagesOf(files)) ? 'Check the page numbers.' : null);

const Pages = <Options extends { ranges: string }>({ options, onChange, files }: PanelProps<Options>) => (
    <PagesField value={options.ranges} onChange={(ranges) => onChange({ ranges } as Partial<Options>)} pageCount={pagesOf(files)} />
);

const verb = (one: string, many: string) => (files: ToolFile[]) => (files.length > 1 ? many.replace('#', String(files.length)) : one);

const merge: ToolUi<o.MergeOptions> = {
    defaults: o.DEFAULT_MERGE_OPTIONS,
    action: verb('Merge PDFs', 'Merge # PDFs'),
    minFiles: 2, canSort: true, canRotate: true,
    Panel: ({ options, onChange, files }) => (
        <>
            <TextField label="Name of the new file" value={options.filename ?? ''} placeholder={files[0] ? `${files[0].name.replace(/\.pdf$/i, '')}-merged` : 'merged'} onChange={(filename) => onChange({ filename })} />
            <Toggle label="Add a bookmark for each file" hint="Makes a long PDF easy to jump through." checked={options.bookmarks} onChange={(bookmarks) => onChange({ bookmarks })} />
        </>
    ),
};

const SPLIT_MODES: { value: o.SplitOptions['mode']; label: string; hint: string }[] = [
    { value: 'range', label: 'By page ranges', hint: 'Each range becomes its own file' },
    { value: 'extract-selected', label: 'Pick pages', hint: 'Click the pages you want' },
    { value: 'fixed', label: 'Every few pages', hint: 'Equal parts' },
    { value: 'extract-all', label: 'Every page', hint: 'One file per page' },
    { value: 'size', label: 'By file size', hint: 'Parts that fit an email limit' },
];

const split: ToolUi<o.SplitOptions> = {
    defaults: o.DEFAULT_SPLIT_OPTIONS,
    action: 'Split PDF',
    Stage: pagesStage<o.SplitOptions>({ whenEmpty: 'none', when: ({ mode }) => mode === 'extract-selected' || mode === 'range' }),
    problem: (files, { mode, ranges, every, maxMegabytes }) => {
        if (mode === 'range' || mode === 'extract-selected') {
            if (!ranges.trim()) return mode === 'range' ? 'Type the page ranges, or click pages.' : 'Click the pages you want.';
            return checkRanges(files, { ranges });
        }
        if (mode === 'fixed' && !(every >= 1)) return 'Type how many pages each part gets.';
        return mode === 'size' && !(maxMegabytes > 0) ? 'Type the largest size of a part.' : null;
    },
    Panel: ({ options, onChange, files }) => (
        <>
            <ChoiceList label="How to split" value={options.mode} options={SPLIT_MODES} onChange={(mode) => onChange({ mode })} />
            {(options.mode === 'range' || options.mode === 'extract-selected') && (
                <PagesField label={options.mode === 'range' ? 'Ranges' : 'Pages'} required value={options.ranges} onChange={(ranges) => onChange({ ranges })} pageCount={pagesOf(files)} />
            )}
            {options.mode === 'fixed' && <NumberField label="Pages in each part" min={1} value={options.every} onChange={(every) => onChange({ every })} />}
            {options.mode === 'size' && <NumberField label="Largest part" min={0.1} max={1000} step={0.5} unit="MB" value={options.maxMegabytes} onChange={(maxMegabytes) => onChange({ maxMegabytes })} />}
            {(options.mode === 'range' || options.mode === 'extract-selected') && <Toggle label="Put everything in one PDF" checked={options.oneFile} onChange={(oneFile) => onChange({ oneFile })} />}
        </>
    ),
};

type RotateSettings = o.RotateOptions & { turnedFile?: string };

/** Turns made by hand belong to the one file they were made on, not to a file added or left later. */
const turnsByHand = (files: ToolFile[], { pages, turnedFile }: RotateSettings) => (files.length === 1 && files[0].id === turnedFile ? pages : undefined);

/** The settings turn all pages alike, and the button on a page turns only that one. */
const RotateStage = ({ files, options, onChange, actions }: StageProps<RotateSettings>) => {
    const [file] = files;
    const single = files.length === 1 && file.status === 'ready';
    const { doc } = usePdfDocument(single ? file.blob : null);
    const sizes = usePageSizes(doc);
    if (!single) return <FileGrid files={files} actions={actions} canAdd />;
    const byHand = turnsByHand(files, options)?.[0];
    const some = options.which === 'range' ? rangesToPages(options.ranges, file.pages ?? 0, 'all') ?? new Set<number>() : null;
    const planned = (page: number): number => {
        if (some && !some.has(page)) return 0;
        if (byHand?.[page] !== undefined) return byHand[page];
        const size = sizes[page];
        if (options.which === 'portrait' && size && size.width > size.height) return 0;
        if (options.which === 'landscape' && size && size.width <= size.height) return 0;
        return options.angle;
    };
    const turnOne = (page: number) => onChange({
        pages: { 0: { ...byHand, [page]: (planned(page) + 90) % 360 } }, turnedFile: file.id,
        ...(some && !some.has(page) && { ranges: pagesToRanges([...some, page]) }),
    });
    return (
        <PagePicker
            file={file} whenEmpty="all" ranges={some ? options.ranges : ''}
            onRanges={(ranges) => onChange({ which: 'range', ranges })} onTurn={turnOne}
            turnOf={planned}
        />
    );
};

const rotate: ToolUi<RotateSettings> = {
    defaults: o.DEFAULT_ROTATE_OPTIONS,
    action: verb('Rotate PDF', 'Rotate # PDFs'),
    Stage: RotateStage,
    problem: (files, options) => (options.which === 'range' ? checkRanges(files, options) : null),
    prepare: (options, files) => ({ ...options, pages: turnsByHand(files, options) }),
    Panel: ({ options, onChange, files }) => (
        <>
            <Segmented label="Turn" value={options.angle} options={[{ value: 270, label: 'Left' }, { value: 90, label: 'Right' }, { value: 180, label: 'Upside down' }]} onChange={(angle) => onChange({ angle })} />
            <SelectField
                label="Which pages" value={options.which} onChange={(which) => onChange({ which })}
                options={[{ value: 'all', label: 'All pages' }, { value: 'portrait', label: 'Upright pages only' }, { value: 'landscape', label: 'Wide pages only' }, { value: 'range', label: 'Some pages' }]}
            />
            {options.which === 'range' && <Pages options={options} onChange={onChange} files={files} />}
            {turnsByHand(files, options) && (
                <div>
                    <p className="text-ink-soft">Pages you turned by hand keep their own turn.</p>
                    <Button
                        look="quiet" size="sm" className="-ml-3"
                        onClick={() => { onChange({ pages: undefined }); requestAnimationFrame(() => focusWhenLost(document.querySelector<HTMLElement>('#tool-panel :checked'))); }}
                    >
                        Undo the turns by hand
                    </Button>
                </div>
            )}
        </>
    ),
};

const STYLE_CHOICES: { value: o.PageNumberOptions['style']; label: string }[] = [{ value: 'decimal', label: '1, 2, 3' }, { value: 'roman', label: 'i, ii, iii' }, { value: 'letters', label: 'a, b, c' }];

const pageNumbers: ToolUi<o.PageNumberOptions> = {
    defaults: o.DEFAULT_PAGE_NUMBER_OPTIONS,
    action: 'Add page numbers',
    problem: (files, options) => (options.format.includes('{n}') ? checkRanges(files, options) : 'The text needs {n}, where the number goes.'),
    Stage: pagesStage<o.PageNumberOptions>({
        overlay: (options, total) => {
            const Numbered = (page: number, size: { width: number; height: number }, order: number) => <OverlayShape overlay={pageNumberOverlay(options, { pageIndex: page, ...size }, order, total)} imageUrls={{}} />;
            return Numbered;
        },
    }),
    Panel: ({ options, onChange, files }) => (
        <>
            <div className="flex gap-6">
                <PositionGrid label="Place" value={options.position} spots={['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right']} onChange={(position) => onChange({ position })} />
                <div className="min-w-0 flex-1"><NumberField label="Start at" value={options.start} min={0} onChange={(start) => onChange({ start })} /></div>
            </div>
            <SelectField
                label="Text" value={['{n}', 'Page {n}', '{n} / {total}', 'Page {n} of {total}'].includes(options.format) ? options.format : 'own'}
                onChange={(format) => onChange({ format: format === 'own' ? '- {n} -' : format })}
                options={[{ value: '{n}', label: '1' }, { value: 'Page {n}', label: 'Page 1' }, { value: '{n} / {total}', label: '1 / 9' }, { value: 'Page {n} of {total}', label: 'Page 1 of 9' }, { value: 'own', label: 'My own text' }]}
            />
            {!['{n}', 'Page {n}', '{n} / {total}', 'Page {n} of {total}'].includes(options.format) && (
                <TextField label="My own text" value={options.format} onChange={(format) => onChange({ format })} hint={`{n} is the number, {total} the last one. Looks like: ${pageNumberText(options, 0, 9)}`} />
            )}
            <Segmented label="Numbers" value={options.style} options={STYLE_CHOICES} onChange={(style) => onChange({ style })} />
            <Pages options={options} onChange={onChange} files={files} />
            <Slider label="Text size" min={6} max={36} value={options.fontSize} format={(value) => `${value} pt`} onChange={(fontSize) => onChange({ fontSize })} />
            <Slider label="Distance from the edge" min={8} max={90} value={options.margin} format={(value) => `${Math.round(value / 2.835)} mm`} onChange={(margin) => onChange({ margin })} />
            <ColorField label="Colour" value={options.color} onChange={(color) => onChange({ color })} />
            <Toggle label="Bold" checked={options.bold} onChange={(bold) => onChange({ bold })} />
            <Toggle label="Mirror on even pages" hint="For printing on both sides." checked={options.mirror} onChange={(mirror) => onChange({ mirror })} />
        </>
    ),
};

const watermark: ToolUi<o.WatermarkOptions & { imageUrl?: string }> = {
    defaults: o.DEFAULT_WATERMARK_OPTIONS,
    action: 'Add watermark',
    problem: (files, options) => (options.kind === 'text' ? (options.text.trim() ? checkRanges(files, options) : 'Type the watermark text.') : options.image ? checkRanges(files, options) : 'Choose a picture.'),
    Stage: pagesStage<o.WatermarkOptions & { imageUrl?: string }>({
        overlay: (options) => {
            const Marked = (page: number, size: { width: number; height: number }) => watermarkOverlays(options, { pageIndex: page, ...size }).map((overlay) => <OverlayShape key={overlay.id} overlay={overlay} imageUrls={{ watermark: options.imageUrl ?? '' }} />);
            return Marked;
        },
    }),
    Panel: ({ options, onChange, files }) => (
        <>
            <Segmented label="Watermark" value={options.kind} options={[{ value: 'text', label: 'Text' }, { value: 'image', label: 'Picture' }]} onChange={(kind) => onChange({ kind })} />
            {options.kind === 'text' ? (
                <>
                    <TextField label="Text" value={options.text} onChange={(text) => onChange({ text })} />
                    <Slider label="Text size" min={10} max={200} value={options.fontSize} format={(value) => `${value} pt`} onChange={(fontSize) => onChange({ fontSize })} />
                    <ColorField label="Colour" value={options.color} onChange={(color) => onChange({ color })} />
                    <Toggle label="Bold" checked={options.bold} onChange={(bold) => onChange({ bold })} />
                </>
            ) : (
                <>
                    <label className="block font-semibold">
                        Picture
                        <input
                            type="file" accept="image/*" className="mt-1.5 block w-full font-normal file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-md file:border-0 file:bg-action file:px-4 file:font-semibold file:text-on-action"
                            onChange={async (event) => { const file = event.target.files?.[0]; if (file) { const { url, ...image } = await readPicture(file, { maxEdge: 2000 }); onChange({ image, imageUrl: url }); } }}
                        />
                    </label>
                    <Slider label="Width" min={0.05} max={1} step={0.05} value={options.imageScale} format={(value) => `${Math.round(value * 100)}% of the page`} onChange={(imageScale) => onChange({ imageScale })} />
                </>
            )}
            <Slider label="Strength" min={0.05} max={1} step={0.05} value={options.opacity} format={(value) => `${Math.round(value * 100)}%`} onChange={(opacity) => onChange({ opacity })} />
            <Slider label="Angle" min={-90} max={90} step={5} value={options.rotation} format={(value) => `${value}\u00b0`} onChange={(rotation) => onChange({ rotation })} />
            <Segmented label="Repeat" value={options.placement} options={[{ value: 'single', label: 'Once' }, { value: 'tile', label: 'All over' }]} onChange={(placement) => onChange({ placement })} />
            {options.placement === 'single' && <PositionGrid label="Place" value={options.position} onChange={(position) => onChange({ position })} />}
            <Segmented label="Layer" value={options.layer} options={[{ value: 'over', label: 'Over the page' }, { value: 'under', label: 'Behind the text' }]} onChange={(layer) => onChange({ layer })} />
            <Pages options={options} onChange={onChange} files={files} />
        </>
    ),
    prepare: ({ imageUrl: _url, ...options }) => options,
};

const compress: ToolUi<o.CompressOptions> = {
    defaults: o.DEFAULT_COMPRESS_OPTIONS,
    action: verb('Compress PDF', 'Compress # PDFs'),
    problem: (_files, { targetKilobytes }) => (targetKilobytes !== null && !(targetKilobytes > 0) ? 'Type the size you need.' : null),
    Panel: ({ options, onChange }) => (
        <>
            <ChoiceList
                label="How much smaller" value={options.targetKilobytes !== null ? 'target' : options.level}
                onChange={(level) => onChange(level === 'target' ? { targetKilobytes: 1000 } : { level, targetKilobytes: null })}
                options={[
                    { value: 'light', label: 'Light', hint: 'Looks the same, also in print' },
                    { value: 'balanced', label: 'Balanced', hint: 'Good on screen and on paper' },
                    { value: 'strong', label: 'Strong', hint: 'Smallest file, softer pictures' },
                    { value: 'target', label: 'To a size', hint: 'For uploads with a limit' },
                ]}
            />
            {options.targetKilobytes !== null && <NumberField label="No larger than" unit="KB" min={20} max={500_000} step={50} value={options.targetKilobytes} onChange={(targetKilobytes) => onChange({ targetKilobytes })} />}
        </>
    ),
};

const RepairDetails = ({ details }: { details: unknown }) => (
    <section className="bg-sheet p-5 text-ink sm:p-8">
        <h2 className="type-title text-xl">What was found</h2>
        {(details as RepairReport[]).map((report) => (
            <div key={report.name} className="mt-4">
                <p className="break-words font-semibold">{report.name}: {count(report.pages, 'page')} saved{report.method === 'pictures' ? ' as pictures' : ''}</p>
                {report.emptyPages.length > 0 && <p>Pages {report.emptyPages.map((page) => page + 1).join(', ')} came back empty.</p>}
                {report.problems.length > 0 && <ul className="mt-1 list-disc pl-5 text-ink-soft">{report.problems.slice(0, 8).map((problem) => <li key={problem} className="break-words">{problem}</li>)}</ul>}
            </div>
        ))}
    </section>
);

const repair: ToolUi<o.RepairOptions> = { defaults: {}, action: verb('Repair PDF', 'Repair # PDFs'), Details: RepairDetails };

const ocr: ToolUi<o.OcrOptions> = {
    defaults: o.DEFAULT_OCR_OPTIONS,
    action: 'Read the text',
    Stage: pagesStage<o.OcrOptions>(),
    problem: (files, options) => (options.languages.length === 0 ? 'Choose at least one language.' : checkRanges(files, options)),
    Panel: ({ options, onChange, files }) => (
        <>
            <fieldset>
                <legend className="font-semibold">Languages in the document</legend>
                <p className="mb-2 text-[0.95rem] text-ink-soft">Fewer languages read faster and better.</p>
                <div className="grid grid-cols-2 gap-x-3">
                    {(Object.keys(o.OCR_LANGUAGES) as o.OcrLanguage[]).map((code) => (
                        <Toggle key={code} label={o.OCR_LANGUAGES[code]} checked={options.languages.includes(code)} onChange={(on) => onChange({ languages: on ? [...options.languages, code] : options.languages.filter((item) => item !== code) })} />
                    ))}
                </div>
            </fieldset>
            <Segmented label="Result" value={options.output} options={[{ value: 'pdf', label: 'Searchable PDF' }, { value: 'text', label: 'Text file' }]} onChange={(output) => onChange({ output })} />
            <Pages options={options} onChange={onChange} files={files} />
            <Toggle label="Read pages that already have text" hint="For PDFs whose text copies as nonsense." checked={options.redo} onChange={(redo) => onChange({ redo })} />
        </>
    ),
};

const strengthOf = (password: string): string => {
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((kind) => kind.test(password)).length;
    const score = password.length + (kinds * 2);
    return score < 12 ? 'Easy to guess. Use more letters.' : score < 18 ? 'Fair. A longer one is safer.' : 'Strong.';
};

const protect: ToolUi<o.ProtectOptions & { repeat: string }> = {
    defaults: { ...o.DEFAULT_PROTECT_OPTIONS, repeat: '' },
    action: verb('Protect PDF', 'Protect # PDFs'),
    problem: (_files, { password, repeat, allowPrint, allowCopy, allowEdit }) => {
        if (!password && allowPrint && allowCopy && allowEdit) return 'Type a password.';
        return password !== repeat ? 'The two passwords are not the same yet.' : null;
    },
    prepare: ({ repeat: _repeat, ...options }) => options,
    Panel: ({ options, onChange }) => (
        <>
            <TextField label="Password" type="password" autoComplete="new-password" value={options.password} onChange={(password) => onChange({ password })} hint={options.password ? strengthOf(options.password) : 'Nobody can recover it, so keep it somewhere safe.'} />
            <TextField label="The same password again" type="password" autoComplete="new-password" value={options.repeat} onChange={(repeat) => onChange({ repeat })} />
            <fieldset>
                <legend className="mb-1 font-semibold">Readers may</legend>
                <Toggle label="Print" checked={options.allowPrint} onChange={(allowPrint) => onChange({ allowPrint })} />
                <Toggle label="Copy text and pictures" checked={options.allowCopy} onChange={(allowCopy) => onChange({ allowCopy })} />
                <Toggle label="Change the file" checked={options.allowEdit} onChange={(allowEdit) => onChange({ allowEdit })} />
            </fieldset>
            <p className="text-[0.95rem] text-ink-soft">Only the password really locks a file. Some programs ignore the other limits.</p>
        </>
    ),
};

const unlock: ToolUi<o.UnlockOptions> = {
    defaults: { passwords: {} },
    action: verb('Unlock PDF', 'Unlock # PDFs'),
    keepsLocked: true,
    problem: (files) => {
        const open = files.find((file) => file.status === 'ready');
        if (open) return `${open.name} is not locked. Remove it from the list.`;
        return files.some((file) => file.status === 'locked' && file.problem !== 'limits' && !file.password) ? 'Type the password of each file.' : null;
    },
    prepare: (_options, files) => ({ passwords: Object.fromEntries(files.map((file, index) => [index, file.password])) }),
};

const pdfToJpg: ToolUi<o.PdfToImageOptions> = {
    defaults: o.DEFAULT_PDF_TO_IMAGE_OPTIONS,
    action: ({ length }, { mode }) => (mode === 'pictures' ? 'Take the pictures out' : length > 1 ? `Convert ${length} PDFs` : 'Convert to images'),
    problem: (files, options) => (options.mode === 'pages' ? checkRanges(files, options) : null),
    Stage: pagesStage<o.PdfToImageOptions>({ when: ({ mode }) => mode === 'pages' }),
    Panel: ({ options, onChange, files }) => (
        <>
            <ChoiceList label="What you get" value={options.mode} onChange={(mode) => onChange({ mode })} options={[{ value: 'pages', label: 'Pages as images', hint: 'One image for each page' }, { value: 'pictures', label: 'Photos in the PDF', hint: 'The pictures inside the file' }]} />
            {options.mode === 'pages' && (
                <>
                    <Segmented label="Format" value={options.format} options={[{ value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }, { value: 'webp', label: 'WebP' }]} onChange={(format) => onChange({ format })} />
                    <Segmented label="Sharpness" value={options.dpi} options={[{ value: 72, label: '72 dpi', title: 'Small, for the web' }, { value: 150, label: '150 dpi', title: 'Good for screens' }, { value: 300, label: '300 dpi', title: 'For printing' }]} onChange={(dpi) => onChange({ dpi })} />
                    {options.format !== 'png' && <Slider label="Quality" min={0.4} max={1} step={0.05} value={options.quality} format={(value) => `${Math.round(value * 100)}%`} onChange={(quality) => onChange({ quality })} />}
                    {options.format !== 'jpg' && <Toggle label="See-through background" checked={options.transparent} onChange={(transparent) => onChange({ transparent })} />}
                    <Pages options={options} onChange={onChange} files={files} />
                </>
            )}
        </>
    ),
};

const pdfToWord: ToolUi<o.PdfToWordOptions> = {
    defaults: o.DEFAULT_PDF_TO_WORD_OPTIONS,
    action: verb('Convert to Word', 'Convert # PDFs'),
    problem: checkRanges, Stage: pagesStage<o.PdfToWordOptions>(),
    Panel: ({ options, onChange, files }) => (
        <>
            <ChoiceList label="Pages in Word" value={options.layout} onChange={(layout) => onChange({ layout })} options={[{ value: 'pages', label: 'Like the PDF', hint: 'Page breaks stay where they are' }, { value: 'flow', label: 'Running text', hint: 'Easier for longer edits' }]} />
            <Toggle label="Keep pictures" checked={options.images} onChange={(images) => onChange({ images })} />
            <Pages options={options} onChange={onChange} files={files} />
        </>
    ),
};

const pdfToPowerpoint: ToolUi<o.PdfToPowerPointOptions> = {
    defaults: o.DEFAULT_PDF_TO_POWERPOINT_OPTIONS,
    action: verb('Convert to PowerPoint', 'Convert # PDFs'),
    problem: checkRanges, Stage: pagesStage<o.PdfToPowerPointOptions>(),
    Panel: ({ options, onChange, files }) => (
        <>
            <ChoiceList label="Slides" value={options.mode} onChange={(mode) => onChange({ mode })} options={[{ value: 'editable', label: 'Text you can edit', hint: 'Text boxes over the artwork' }, { value: 'picture', label: 'Exact picture', hint: 'Looks the same, cannot be edited' }]} />
            <Pages options={options} onChange={onChange} files={files} />
        </>
    ),
};

const pdfToExcel: ToolUi<o.PdfToExcelOptions> = {
    defaults: o.DEFAULT_PDF_TO_EXCEL_OPTIONS,
    action: verb('Convert to Excel', 'Convert # PDFs'),
    problem: checkRanges, Stage: pagesStage<o.PdfToExcelOptions>(),
    Panel: ({ options, onChange, files }) => (
        <>
            <ChoiceList label="Sheets" value={options.layout} onChange={(layout) => onChange({ layout })} options={[{ value: 'tables', label: 'One for each table', hint: 'Tables over several pages are joined' }, { value: 'pages', label: 'One for each page', hint: 'With all the text of the page' }]} />
            <Toggle label="Turn numbers and dates into values" hint="So Excel can calculate with them." checked={options.numbers} onChange={(numbers) => onChange({ numbers })} />
            <Pages options={options} onChange={onChange} files={files} />
        </>
    ),
};

const pdfToMarkdown: ToolUi<o.PdfToMarkdownOptions> = {
    defaults: o.DEFAULT_PDF_TO_MARKDOWN_OPTIONS,
    action: verb('Convert to Markdown', 'Convert # PDFs'),
    problem: checkRanges, Stage: pagesStage<o.PdfToMarkdownOptions>(),
    Panel: ({ options, onChange, files }) => (
        <>
            <Toggle label="Save pictures too" hint="In a ZIP with the text." checked={options.images} onChange={(images) => onChange({ images })} />
            <Toggle label="Leave out headers, footers and page numbers" checked={options.skipRunningText} onChange={(skipRunningText) => onChange({ skipRunningText })} />
            <Toggle label="Mark where each page starts" checked={options.pageMarks} onChange={(pageMarks) => onChange({ pageMarks })} />
            <Pages options={options} onChange={onChange} files={files} />
        </>
    ),
};

const pdfToPdfa: ToolUi<o.PdfToPdfaOptions> = {
    defaults: o.DEFAULT_PDF_TO_PDFA_OPTIONS,
    action: verb('Convert to PDF/A', 'Convert # PDFs'),
    Panel: ({ options, onChange }) => (
        <>
            <p>Makes a PDF/A-2b file for the archive: fonts and colours are described in the file, and scripts are removed.</p>
            <Segmented label="Sharpness of pages that become pictures" value={options.dpi} options={[{ value: 150, label: '150 dpi' }, { value: 250, label: '250 dpi' }, { value: 300, label: '300 dpi' }]} onChange={(dpi) => onChange({ dpi })} />
            <p className="text-[0.95rem] text-ink-soft">Pages are only turned into pictures when the file lacks a font or uses printing inks. Their text stays searchable.</p>
        </>
    ),
};

const jpgToPdf: ToolUi<o.JpgToPdfOptions> = {
    defaults: o.DEFAULT_JPG_TO_PDF_OPTIONS,
    action: verb('Convert to PDF', 'Convert # images'),
    canSort: true, canRotate: true,
    Panel: ({ options, onChange, files }) => (
        <>
            <SelectField label="Page size" value={options.pageSize} onChange={(pageSize) => onChange({ pageSize })} options={[{ value: 'fit', label: 'Same as the image' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'US Letter' }, { value: 'legal', label: 'US Legal' }]} />
            {options.pageSize !== 'fit' && (
                <>
                    <Segmented label="Direction" value={options.orientation} options={[{ value: 'auto', label: 'Automatic' }, { value: 'portrait', label: 'Upright' }, { value: 'landscape', label: 'Wide' }]} onChange={(orientation) => onChange({ orientation })} />
                    <Segmented label="Image" value={options.fitMode} options={[{ value: 'contain', label: 'Show all of it' }, { value: 'cover', label: 'Fill the page' }]} onChange={(fitMode) => onChange({ fitMode })} />
                </>
            )}
            <Segmented label="Margin" value={options.margin} options={[{ value: 'none', label: 'None' }, { value: 'small', label: 'Small' }, { value: 'big', label: 'Large' }]} onChange={(margin) => onChange({ margin })} />
            {files.length > 1 && <Toggle label="Put all images in one PDF" checked={options.mergeIntoSinglePdf} onChange={(mergeIntoSinglePdf) => onChange({ mergeIntoSinglePdf })} />}
        </>
    ),
};

const Archive = ({ options, onChange }: { options: o.OfficeOptions; onChange: (patch: Partial<o.OfficeOptions>) => void }) => (
    <>
        <Toggle label="Save for the archive (PDF/A)" checked={options.archive} onChange={(archive) => onChange({ archive })} />
        <p className="text-[0.95rem] text-ink-soft">The first time, a converter of about 80 MB is downloaded. After that it also works offline.</p>
    </>
);

const wordToPdf: ToolUi<o.OfficeOptions> = {
    defaults: o.DEFAULT_WORD_TO_PDF_OPTIONS, action: verb('Convert to PDF', 'Convert # files'),
    Panel: ({ options, onChange }) => <Archive options={options} onChange={onChange} />,
};

const powerpointToPdf: ToolUi<o.PowerpointOptions> = {
    defaults: o.DEFAULT_POWERPOINT_TO_PDF_OPTIONS, action: verb('Convert to PDF', 'Convert # files'),
    Panel: ({ options, onChange }) => (
        <>
            <Toggle label="Add pages with the speaker notes" checked={options.notes} onChange={(notes) => onChange({ notes })} />
            <Archive options={options} onChange={onChange} />
        </>
    ),
};

const excelToPdf: ToolUi<o.ExcelOptions> = {
    defaults: o.DEFAULT_EXCEL_TO_PDF_OPTIONS, action: verb('Convert to PDF', 'Convert # files'),
    Panel: ({ options, onChange }) => (
        <>
            <ChoiceList label="Fit on the page" value={options.fit} onChange={(fit) => onChange({ fit })} options={[{ value: 'width', label: 'All columns on one page', hint: 'Best for wide sheets' }, { value: 'page', label: 'Each sheet on one page', hint: 'Small print for large sheets' }, { value: 'none', label: 'As set in the file', hint: 'Uses its own print settings' }]} />
            <Segmented label="Direction" value={options.orientation} options={[{ value: 'keep', label: 'As set' }, { value: 'portrait', label: 'Upright' }, { value: 'landscape', label: 'Wide' }]} onChange={(orientation) => onChange({ orientation })} />
            <Archive options={options} onChange={onChange} />
        </>
    ),
};

 
export const SIMPLE_UIS: Partial<Record<OperationId, ToolUi<any>>> = {
    merge, split, rotate, 'page-numbers': pageNumbers, watermark, compress, repair, ocr, protect, unlock,
    'pdf-to-jpg': pdfToJpg, 'pdf-to-word': pdfToWord, 'pdf-to-powerpoint': pdfToPowerpoint, 'pdf-to-excel': pdfToExcel, 'pdf-to-markdown': pdfToMarkdown, 'pdf-to-pdfa': pdfToPdfa,
    'jpg-to-pdf': jpgToPdf, 'word-to-pdf': wordToPdf, 'powerpoint-to-pdf': powerpointToPdf, 'excel-to-pdf': excelToPdf,
};
