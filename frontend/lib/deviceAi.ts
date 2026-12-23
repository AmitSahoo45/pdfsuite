/** The AI models that Chrome and Edge bring along. They run on this device; Opera, Firefox and Safari do not offer them. */

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';
interface Monitor { addEventListener: (type: 'downloadprogress', listener: (event: { loaded: number }) => void) => void }
interface CreateOptions { signal?: AbortSignal; monitor?: (monitor: Monitor) => void }
interface Session { destroy?: () => void; inputQuota?: number; measureInputUsage?: (text: string, options?: { signal?: AbortSignal }) => Promise<number> }

export interface DeviceTranslator extends Session { translate: (text: string, options?: { signal?: AbortSignal }) => Promise<string> }
export interface DeviceSummarizer extends Session { summarize: (text: string, options?: { signal?: AbortSignal; context?: string }) => Promise<string> }

interface Pair { sourceLanguage: string; targetLanguage: string }
export interface SummarizerSettings { type: 'key-points' | 'tldr'; format: 'plain-text' | 'markdown'; length: 'short' | 'medium' | 'long'; expectedInputLanguages?: string[]; outputLanguage?: string }

interface Api<Settings, Made> {
    availability: (settings: Settings) => Promise<Availability>;
    create: (settings: Settings & CreateOptions) => Promise<Made>;
}

const api = <Settings, Made>(name: 'Translator' | 'Summarizer') => (globalThis as unknown as Record<string, Api<Settings, Made> | undefined>)[name];

export const translatorApi = () => api<Pair, DeviceTranslator>('Translator');
export const summarizerApi = () => api<SummarizerSettings, DeviceSummarizer>('Summarizer');

/** Languages the built-in summarizer reads and writes. */
export const SUMMARY_LANGUAGES = ['en', 'es', 'ja', 'de', 'fr'];

export const canUse = async <Settings>(found: Api<Settings, unknown> | undefined, settings: Settings): Promise<boolean> => {
    if (!found) return false;
    try { return (await found.availability(settings)) !== 'unavailable'; } catch { return false; }
};

/** Starts a model. The browser downloads it the first time, and only right after a click. */
export const startModel = async <Settings, Made>(found: Api<Settings, Made>, settings: Settings, signal: AbortSignal | undefined, onDownload: (share: number) => void): Promise<Made> => {
    try {
        return await found.create({ ...settings, signal, monitor: (monitor) => monitor.addEventListener('downloadprogress', ({ loaded }) => onDownload(loaded)) });
    } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error('The AI in this browser could not start. It may need more free disk space, or a connection to download its model.');
    }
};
