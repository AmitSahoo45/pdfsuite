'use client';

import Link from 'next/link';
import { useEffect } from 'react';

import Message from '@/components/site/Message';
import Button, { buttonClass } from '@/components/ui/button';

const AppError = ({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) => {
    useEffect(() => { console.error('Unhandled route error:', error); }, [error]);
    return (
        <Message
            title="This page stopped working"
            actions={<><Button size="lg" onClick={reset}>Try again</Button><Link href="/" className={buttonClass('secondary', 'lg')}>See all tools</Link></>}
        >
            <p>Your original files are not affected. If it happens again, reload the page.</p>
        </Message>
    );
};

export default AppError;
