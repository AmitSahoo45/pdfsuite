import type { Metadata } from 'next';
import Link from 'next/link';

import Message from '@/components/site/Message';
import { buttonClass } from '@/components/ui/button';

export const metadata: Metadata = { title: 'No connection', robots: { index: false } };

const Offline = () => (
    <Message title="You are offline" actions={<Link href="/" className={buttonClass('primary', 'lg')}>See all tools</Link>}>
        <p>This page is not saved on your device yet. Pages you opened before still work. To have the tools at hand next time, press “Save for offline use” on the home page while you are connected.</p>
    </Message>
);

export default Offline;
