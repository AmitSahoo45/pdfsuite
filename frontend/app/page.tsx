import type { Metadata } from 'next';
import Link from 'next/link';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import InstallButton from '@/components/home/InstallButton';
import OfflineButton from '@/components/home/OfflineButton';
import StartSheet from '@/components/home/StartSheet';
import ToolWall from '@/components/home/ToolWall';
import { TOOLS, TOOL_LIST, getToolGroup, toolPath } from '@/constants/tools';
import { WORKFLOW_PRESETS } from '@/constants/workflows';
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/site';
import type { ToolId } from '@/types/tool';

export const metadata: Metadata = {
    title: { absolute: SITE_TITLE },
    description: SITE_DESCRIPTION,
    alternates: { canonical: '/' },
};

const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: SITE_NAME,
    url: SITE_URL,
    description: SITE_DESCRIPTION,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Any',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    featureList: TOOL_LIST.map(({ name }) => name),
};

const onDevice = TOOL_LIST.filter(({ runsOn }) => runsOn === 'device').length;

const ToolLink = ({ id }: { id: ToolId }) => <Link href={toolPath(id)} className="font-semibold underline decoration-2 underline-offset-4">{TOOLS[id].name}</Link>;

const Home = () => (
    <>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />

        <div className="mx-auto grid max-w-[92rem] items-center gap-x-10 gap-y-6 overflow-x-clip px-4 pb-9 pt-5 sm:gap-y-8 sm:px-6 sm:pt-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:px-10 lg:pt-10">
            <div>
                <h1 className="type-display text-[clamp(2.4rem,6vw,5.6rem)]"><span className="block">Every PDF tool.</span> <span className="block">Your files stay put.</span></h1>
                <p className="mt-4 max-w-[36rem] text-lg text-ink-soft sm:mt-6 sm:text-xl">
                    Merge, shrink, convert, edit and sign PDFs right in your browser. Free, with no account and no daily limit.
                </p>
            </div>
            <StartSheet />
        </div>

        <ToolWall />

        <section className="mx-auto max-w-[92rem] px-4 py-20 sm:px-6 lg:px-10">
            <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
                <div>
                    <h2 className="type-title text-4xl">Several steps in one go</h2>
                    <p className="mt-3 max-w-[38rem] text-lg text-ink-soft">Chain tools into a workflow, save it on this device, and run it on the next pile of files.</p>
                </div>
                <Link href="/workflows" className="inline-flex min-h-14 items-center rounded-md bg-action px-7 text-lg font-semibold text-on-action hover:bg-action-hover">Build a workflow</Link>
            </div>
            <ul className="mt-9 grid gap-5 lg:grid-cols-3">
                {WORKFLOW_PRESETS.map((preset) => (
                    <li key={preset.id}>
                        <Link href={`/workflows?start=${preset.id}#steps`} className="glyph-host flex h-full flex-col bg-sheet hover:bg-well">
                            <span className="flex">
                                {preset.steps.map(({ id }) => (
                                    <span key={id} data-stock={getToolGroup(id).stock} className="flex flex-1 items-center justify-center bg-band py-5"><ToolGlyph id={id} className="h-16 w-20" /></span>
                                ))}
                            </span>
                            <span className="p-5">
                                <span className="type-title block text-xl">{preset.name}</span>
                                <span className="mt-1.5 block text-ink-soft">{preset.text}</span>
                            </span>
                        </Link>
                    </li>
                ))}
            </ul>
        </section>

        <section className="bg-sheet">
            <div className="mx-auto grid max-w-[92rem] gap-x-16 gap-y-10 px-4 py-20 sm:px-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:px-10">
                <div>
                    <h2 className="type-title text-4xl">What runs where</h2>
                    <p className="mt-4 text-lg text-ink-soft">Most PDF sites upload your file to their computers. Here the tool comes to the file.</p>
                    <div className="mt-6 flex flex-wrap items-start gap-3"><InstallButton /><OfflineButton /></div>
                </div>
                <dl className="divide-y-2 divide-rule text-lg [&>div]:grid [&>div]:gap-x-8 [&>div]:gap-y-1 [&>div]:py-5 [&>div]:sm:grid-cols-[15rem_minmax(0,1fr)] [&_dt]:font-semibold [&>div:first-child]:pt-0">
                    <div><dt>On your device</dt><dd>{onDevice} of {TOOL_LIST.length} tools. The file is never sent anywhere.</dd></div>
                    <div><dt>On our server</dt><dd><ToolLink id="html-to-pdf" />, when you give a web address. Only the address is sent, and nothing is kept.</dd></div>
                    <div><dt>Asks you first</dt><dd><ToolLink id="summarize" /> and <ToolLink id="translate" />. They use the AI in your browser when it has one. If not, you are asked before any text leaves your device.</dd></div>
                    <div><dt>One download</dt><dd>Word, Excel and PowerPoint files need a converter of about 80 MB. Your browser keeps it for next time.</dd></div>
                </dl>
            </div>
        </section>
    </>
);

export default Home;
