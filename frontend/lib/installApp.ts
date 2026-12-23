/** Chrome and Edge offer the installation once, early, so it is kept until someone presses a button. */
interface InstallEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

export const watchInstallOffer = (): (() => void) => {
    const keep = (event: Event) => { event.preventDefault(); offer = event as InstallEvent; tell(); };
    const forget = () => { offer = null; tell(); };
    window.addEventListener('beforeinstallprompt', keep);
    window.addEventListener('appinstalled', forget);
    return () => {
        window.removeEventListener('beforeinstallprompt', keep);
        window.removeEventListener('appinstalled', forget);
    };
};

export const canInstall = (): boolean => offer !== null;

export const onInstallChange = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const installApp = async (): Promise<void> => {
    const event = offer;
    if (!event) return;
    offer = null;
    await event.prompt();
    tell();
};
