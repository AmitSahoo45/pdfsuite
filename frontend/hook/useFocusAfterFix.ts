import { useEffect, useRef, type RefObject } from 'react';

import { focusWhenLost } from '@/lib/focusWhenLost';
import type { ToolFile } from '@/types/workspace';

/** A card loses its field or button when a password opens the file or a repair works. The focus would go with it, so `target` gets it. */
export const useFocusAfterFix = (files: ToolFile[], target: RefObject<HTMLElement | null>): void => {
    const stuck = files.filter(({ status }) => status === 'locked' || status === 'broken').length;
    const before = useRef(stuck);
    useEffect(() => {
        const fewer = stuck < before.current;
        before.current = stuck;
        if (!fewer) return;
        const frame = requestAnimationFrame(() => focusWhenLost(target.current));
        return () => cancelAnimationFrame(frame);
    }, [stuck, target]);
};
