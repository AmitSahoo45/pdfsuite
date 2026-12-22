import type { Metadata } from 'next';
import Link from 'next/link';

import Message from '@/components/site/Message';
import { buttonClass } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } };

const NotFound = () => (
    <Message title="There is no page here" actions={<Link href="/" className={buttonClass('primary', 'lg')}>See all tools</Link>}>
        <p>The address may have a typo, or the page has moved.</p>
    </Message>
);

export default NotFound;
