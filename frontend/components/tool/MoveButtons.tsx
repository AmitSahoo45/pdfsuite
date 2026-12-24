import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { MouseEvent } from 'react';

const look = 'flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-rule aria-disabled:cursor-default aria-disabled:bg-transparent aria-disabled:text-ink/35 pointer-coarse:size-11';

/** Puts a card one place earlier or later, for people who do not drag. At the ends a button is only marked as disabled, so that it keeps the focus. */
const MoveButtons = ({ name, first, last, onMove }: { name: string; first: boolean; last: boolean; onMove: (by: -1 | 1) => void }) => {
    const move = (event: MouseEvent<HTMLButtonElement>, by: -1 | 1) => {
        const button = event.currentTarget;
        onMove(by);
        // The card may have gone to a row that is out of sight.
        requestAnimationFrame(() => button.scrollIntoView({ block: 'nearest' }));
    };
    return (
        <div className="flex">
            <button type="button" className={look} aria-disabled={first} onClick={(event) => { if (!first) move(event, -1); }} aria-label={`Move ${name} earlier`} title="Move earlier"><ArrowLeft className="size-4.5" aria-hidden="true" /></button>
            <button type="button" className={look} aria-disabled={last} onClick={(event) => { if (!last) move(event, 1); }} aria-label={`Move ${name} later`} title="Move later"><ArrowRight className="size-4.5" aria-hidden="true" /></button>
        </div>
    );
};

export default MoveButtons;
