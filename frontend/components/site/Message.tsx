import type { ReactNode } from 'react';

/** A sheet with one message on it: page not found, no network, something broke. */
const Message = ({ title, children, actions }: { title: string; children: ReactNode; actions: ReactNode }) => (
    <div className="mx-auto max-w-[92rem] px-4 py-14 sm:px-6 lg:px-10 lg:py-20">
        <div className="sheet-fold max-w-3xl bg-sheet p-7 sm:p-12" style={{ ['--fold' as string]: '56px' }}>
            <h1 className="type-display pr-10 text-[clamp(2.2rem,5vw,3.8rem)]">{title}</h1>
            <div className="mt-4 max-w-[36rem] text-lg text-ink-soft">{children}</div>
            <div className="mt-8 flex flex-wrap gap-3">{actions}</div>
        </div>
    </div>
);

export default Message;
