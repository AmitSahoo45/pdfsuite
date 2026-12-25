import type { Metadata } from 'next';
import Link from 'next/link';

import { Prose, ProseSection } from '@/components/site/Prose';
import { KEPT_BY_ANTHROPIC } from '@/constants/cloud';
import { TOOL_LIST, toolPath } from '@/constants/tools';
import { SITE_CARD } from '@/lib/site';

const title = 'What runs where';
const description = 'Which PDFSuite tools work entirely on your device, what the few others send, and what is stored in your browser.';

export const metadata: Metadata = {
    title, description,
    alternates: { canonical: '/privacy' },
    openGraph: { type: 'website', url: '/privacy', title, description, images: [SITE_CARD] },
};

const onDevice = TOOL_LIST.filter(({ runsOn }) => runsOn === 'device');

const Privacy = () => (
    <Prose title={title} lead="Your files are opened and changed by your own browser. This page lists every case in which something leaves your device.">
        <ProseSection title="Tools that send nothing">
            <p>{onDevice.length} of {TOOL_LIST.length} tools never send your file, its text or its name anywhere:</p>
            <ul className="columns-2 gap-8 sm:columns-3">
                {onDevice.map(({ id, name }) => <li key={id} className="py-0.5"><Link href={toolPath(id)}>{name}</Link></li>)}
            </ul>
            <p>You can check this: use a tool once, disconnect from the internet, and use it again.</p>
        </ProseSection>
        <ProseSection title="HTML to PDF">
            <p>When you type a web address, that address is sent to our server. The server opens the page, makes the PDF and sends it back. It stores neither.</p>
            <p>An HTML file that you add yourself stays on your device.</p>
        </ProseSection>
        <ProseSection title="Summarize and Translate">
            <p><strong>On your device.</strong> If your browser has its own AI for the language of your document, it does the work and nothing is sent.</p>
            <p><strong>In the cloud.</strong> Where this site offers it, Claude can do the work instead. Nothing leaves before you press the button that says “Send the text”. The text of the document then goes through our server to Anthropic, the company that makes Claude. The file and its pictures stay with you, and we keep none of it.</p>
            <p>{KEPT_BY_ANTHROPIC} A flagged text can be kept for up to two years, and a few approved people at Anthropic can read it. <a href="https://privacy.anthropic.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data">Read its rules for stored data</a>.</p>
            <p>Claude costs us money, so the cloud has a daily limit and is not for robots. When you press that button, a small script looks at your browser, and Vercel, the company that hosts this site, judges from it whether a person is there. Vercel also tells us your country, because Claude is not offered everywhere. We count what your requests cost under a scrambled form of your internet address, which is a different one each day. The counter is in a database of the company Upstash and deletes itself a day after your last request. Anthropic gets the same scrambled form, so that it can tell visitors apart when someone misuses Claude.</p>
        </ProseSection>
        <ProseSection title="Stored in your browser">
            <p>Your choice of light or dark, workflows you save, and signatures you ask us to remember. The tools themselves are stored too, so that they open without a network. None of it is sent to us, and clearing the site data in your browser deletes it.</p>
            <p>Passwords are never stored, not even in saved workflows.</p>
        </ProseSection>
        <ProseSection title="Visits">
            <p>There are no accounts, no cookies, no advertising and no analytics. Like every website, the company that hosts this one sees your internet address when a page loads. The server functions also use it for a short time to limit how often they can be called.</p>
        </ProseSection>
    </Prose>
);

export default Privacy;
