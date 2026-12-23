'use client';

import { useEffect, useState } from 'react';

import Button from '@/components/ui/button';
import { canWorkOffline, isSavedOffline, saveOffline } from '@/lib/offline';

type State = 'unknown' | 'offer' | 'saved' | 'failed' | number;

/** Saves the tools on the device, for work without a network. */
const OfflineButton = () => {
    const [state, setState] = useState<State>('unknown');
    useEffect(() => { if (canWorkOffline()) setState(isSavedOffline() ? 'saved' : 'offer'); }, []);
    if (state === 'unknown') return null;

    const save = () => {
        setState(0);
        saveOffline(setState).then(() => setState('saved'), () => setState('failed'));
    };
    if (state === 'saved') return <p role="status">Saved on this device. The tools now work without a network. OCR and the converter for Word, Excel and PowerPoint do too, once you have used them.</p>;
    return (
        <div>
            <Button look="secondary" size="lg" onClick={save} disabled={typeof state === 'number'}>{typeof state === 'number' ? `Saving, ${Math.round(state * 100)}%` : 'Save for offline use'}</Button>
            {state === 'failed' && <p role="alert" className="mt-2 text-danger">Not everything could be saved. Check your connection and try again.</p>}
        </div>
    );
};

export default OfflineButton;
