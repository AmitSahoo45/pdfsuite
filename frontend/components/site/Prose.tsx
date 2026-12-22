import type { ReactNode } from 'react';

/** A page of text: big title, one lead sentence, and sections with their heading in the margin. */
export const Prose = ({ title, lead, children }: { title: string; lead: string; children: ReactNode }) => (
    <div className="mx-auto max-w-[92rem] px-4 pb-24 pt-8 sm:px-6 lg:px-10 lg:pt-12">
        <h1 className="type-display text-[clamp(2.4rem,6vw,4.5rem)]">{title}</h1>
        <p className="mt-3 max-w-[42rem] text-lg text-ink-soft">{lead}</p>
        <div className="mt-12 divide-y-2 divide-rule border-t-2 border-rule">{children}</div>
    </div>
);

export const ProseSection = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="grid gap-x-16 gap-y-4 py-9 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <h2 className="type-title text-2xl">{title}</h2>
        <div className="max-w-[44rem] space-y-4 text-lg [&_a]:underline [&_a]:decoration-2 [&_a]:underline-offset-4 [&_strong]:font-semibold">{children}</div>
    </section>
);
