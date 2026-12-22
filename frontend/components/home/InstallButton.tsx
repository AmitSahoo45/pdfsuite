'use client';

import { useSyncExternalStore } from 'react';

import Button from '@/components/ui/button';
import { canInstall, installApp, onInstallChange } from '@/lib/installApp';

/** Only there while the browser offers to install the app. */
const InstallButton = () => {
    const offered = useSyncExternalStore(onInstallChange, canInstall, () => false);
    return offered ? <Button size="lg" onClick={() => void installApp()}>Install PDFSuite</Button> : null;
};

export default InstallButton;
