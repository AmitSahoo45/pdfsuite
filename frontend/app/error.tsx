'use client';

import Link from 'next/link';
import { useEffect } from 'react';

import Message from '@/components/site/Message';
import Button, { buttonClass } from '@/components/ui/button';

/** When this page last loaded itself again, so that it does not do it over and over. */
const AGAIN = 'pdfsuite:again';

/** A page that was open while a new version came out asks for code that is gone. Loading it again gets the new version. */
const loadAgain = (error: Error): boolean => {
    if (error.name !== 'ChunkLoadError') return false;
    try {
        if (Date.now() - Number(sessionStorage.getItem(AGAIN)) < 60_000) return false;
        sessionStorage.setItem(AGAIN, String(Date.now()));
    } catch {
        return false;
    }
    window.location.reload();
    return true;
};

const AppError = ({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) => {
    useEffect(() => { if (!loadAgain(error)) console.error('Unhandled route error:', error); }, [error]);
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
