import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import ToolGlyph from '@/components/glyphs/ToolGlyph';
import ToolClient from '@/components/tool/ToolClient';
import { TOOLS, TOOL_LIST, getToolGroup, toolPath } from '@/constants/tools';
import { SITE_NAME, SITE_URL } from '@/lib/site';

interface Props {
    params: Promise<{ slug: string }>;
}

export const dynamicParams = false;

export const generateStaticParams = () => TOOL_LIST.map(({ slug }) => ({ slug }));

const findTool = async ({ params }: Props) => {
    const { slug } = await params;
    return TOOL_LIST.find((tool) => tool.slug === slug);
};

export const generateMetadata = async (props: Props): Promise<Metadata> => {
    const tool = await findTool(props);
    if (!tool) return {};
    const path = toolPath(tool.id);
    const card = { url: `/og/${tool.slug}.png`, width: 1200, height: 630, alt: `${tool.name}. ${tool.short}` };
    return {
        title: tool.seoTitle,
        description: tool.seoDescription,
        keywords: [tool.name, ...tool.keywords],
        alternates: { canonical: path },
        openGraph: { type: 'website', url: path, siteName: SITE_NAME, title: tool.seoTitle, description: tool.seoDescription, images: [card] },
        twitter: { card: 'summary_large_image', title: tool.seoTitle, description: tool.seoDescription, images: [card] },
    };
};

const ToolPage = async (props: Props) => {
    const tool = await findTool(props);
    if (!tool) notFound();
    const group = getToolGroup(tool.id);
    const related = [...new Set([...tool.next, ...group.tools])].filter((id) => id !== tool.id).slice(0, 6);
    const url = `${SITE_URL}${toolPath(tool.id)}`;

    const structuredData = {
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'WebApplication', name: tool.name, url, description: tool.seoDescription, applicationCategory: 'BusinessApplication',
                operatingSystem: 'Any', browserRequirements: 'Needs a current browser with JavaScript', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            },
            { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: SITE_NAME, item: SITE_URL }, { '@type': 'ListItem', position: 2, name: tool.name, item: url }] },
            ...(tool.faqs.length > 0 ? [{ '@type': 'FAQPage', mainEntity: tool.faqs.map(({ question, answer }) => ({ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } })) }] : []),
        ],
    };

    return (
        <>
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />
            <section data-stock={group.stock} className="tool-band bg-band text-on-band">
                <div className="mx-auto max-w-[92rem] px-4 pb-14 pt-8 sm:px-6 lg:px-10 lg:pt-12">
                    <h1 className="tool-heading type-display text-[clamp(2.4rem,6vw,4.5rem)] text-band-title">{tool.name}</h1>
                    <p className="outside-workspace mt-3 max-w-[42rem] text-lg text-on-band-soft">{tool.lead}</p>
                    <div className="mt-7"><ToolClient id={tool.id} /></div>
                </div>
            </section>

            <div className="outside-workspace mx-auto grid max-w-[92rem] gap-x-16 gap-y-14 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:px-10">
                <section>
                    <h2 className="type-title text-3xl">How it works</h2>
                    <ol className="mt-5 space-y-3 text-lg">
                        {tool.steps.map((step, index) => (
                            <li key={step} className="flex gap-4"><span className="type-title w-6 shrink-0 text-2xl leading-7 text-ink-faint" aria-hidden="true">{index + 1}</span>{step}</li>
                        ))}
                    </ol>
                </section>
                {tool.faqs.length > 0 && (
                    <section>
                        <h2 className="type-title text-3xl">Good to know</h2>
                        <dl className="mt-5 space-y-6">
                            {tool.faqs.map(({ question, answer }) => (
                                <div key={question}><dt className="text-lg font-semibold">{question}</dt><dd className="mt-1 max-w-[38rem] text-ink-soft">{answer}</dd></div>
                            ))}
                        </dl>
                    </section>
                )}
                <nav aria-label="Related tools" className="lg:col-span-2">
                    <h2 className="type-title text-3xl">Works well with</h2>
                    <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                        {related.map((id) => (
                            <li key={id} data-stock={getToolGroup(id).stock}>
                                <Link href={toolPath(id)} className="glyph-host flex h-full flex-col gap-3 bg-band p-4 font-semibold text-on-band">
                                    <ToolGlyph id={id} className="h-14 w-20" />
                                    {TOOLS[id].name}
                                </Link>
                            </li>
                        ))}
                    </ul>
                </nav>
            </div>
        </>
    );
};

export default ToolPage;
