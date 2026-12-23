'use client';

import { useEffect } from 'react';

import { watchInstallOffer } from '@/lib/installApp';
import { canWorkOffline, isSavedOffline, saveOffline, tidyOffline } from '@/lib/offline';
import { whenIdle } from '@/lib/whenIdle';

/** Starts the offline helper. An installed app also refreshes its saved copy when it opens. */
const AppHelper = () => {
    useEffect(() => {
        const stop = watchInstallOffer();
        const start = async () => {
            await navigator.serviceWorker.register('/sw.js');
            await tidyOffline();
            const installed = window.matchMedia('(display-mode: standalone)').matches;
            if (navigator.onLine && (installed || isSavedOffline())) await saveOffline(() => { });
        };
        const callOff = canWorkOffline() ? whenIdle(() => { start().catch(() => { /* the site works without it */ }); }) : undefined;
        return () => { stop(); callOff?.(); };
    }, []);
    return null;
};

export default AppHelper;
