import type { Metadata } from 'next';

import WorkflowClient from '@/components/workflow/WorkflowClient';
import { SITE_CARD } from '@/lib/site';

const title = 'PDF workflows: run several tools in one go';
const description = 'Chain PDF tools such as merge, page numbers, OCR and compress. Save the chain on your device and run it on many files at once, without uploading them.';

export const metadata: Metadata = {
    title,
    description,
    alternates: { canonical: '/workflows' },
    openGraph: { type: 'website', url: '/workflows', title, description, images: [SITE_CARD] },
};

const Workflows = () => (
    <div className="mx-auto max-w-[92rem] px-4 pb-20 pt-8 sm:px-6 lg:px-10 lg:pt-12">
        <h1 className="tool-heading type-display text-[clamp(2.4rem,6vw,4.5rem)]">Workflows</h1>
        <p className="outside-workspace mb-9 mt-3 max-w-[42rem] text-lg text-ink-soft">Put tools in a row and run them on all your files at once. Each step takes what the one before it made.</p>
        {/* The text above goes away while a workflow runs. */}
        <div className="mt-7"><WorkflowClient /></div>
    </div>
);

export default Workflows;
