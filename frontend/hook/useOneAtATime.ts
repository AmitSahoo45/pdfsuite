import { useCallback, useRef } from 'react';

/** Runs one task at a time. What is asked for meanwhile is left out, such as the second half of a double click. */
export const useOneAtATime = () => {
    const busy = useRef(false);
    return useCallback(async (task: () => Promise<void>) => {
        if (busy.current) return;
        busy.current = true;
        try {
            await task();
        } finally {
            busy.current = false;
        }
    }, []);
};
