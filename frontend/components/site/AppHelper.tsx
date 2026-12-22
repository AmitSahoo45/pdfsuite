'use client';

import { useEffect } from 'react';

import { watchInstallOffer } from '@/lib/installApp';
import { canWorkOffline, isSavedOffline, saveOffline } from '@/lib/offline';

/** Starts the offline helper. An installed app also refreshes its saved copy when it opens. */
const AppHelper = () => {
    useEffect(() => {
        const stop = watchInstallOffer();
        if (canWorkOffline()) {
            navigator.serviceWorker.register('/sw.js').then(() => {
                const installed = window.matchMedia('(display-mode: standalone)').matches;
                if (navigator.onLine && (installed || isSavedOffline())) return saveOffline(() => { });
            }).catch(() => { /* the site works without it */ });
        }
        return stop;
    }, []);
    return null;
};

export default AppHelper;
