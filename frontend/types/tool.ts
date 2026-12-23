/** Everything a page, the search box, the home page and workflows need to know about a tool. */
export type ToolId =
    | 'merge' | 'split' | 'organize' | 'rotate' | 'crop' | 'page-numbers'
    | 'compress' | 'repair' | 'ocr'
    | 'protect' | 'unlock' | 'redact'
    | 'pdf-to-jpg' | 'pdf-to-word' | 'pdf-to-powerpoint' | 'pdf-to-excel' | 'pdf-to-markdown' | 'pdf-to-pdfa'
    | 'jpg-to-pdf' | 'word-to-pdf' | 'powerpoint-to-pdf' | 'excel-to-pdf' | 'html-to-pdf' | 'scan-to-pdf'
    | 'edit' | 'sign' | 'forms' | 'watermark'
    | 'compare' | 'summarize' | 'translate';

export type ToolGroupId = 'arrange' | 'fix' | 'protect' | 'turn' | 'make' | 'edit' | 'read';

/** Copy-paper colours. Each group of tools is printed on its own stock. */
export type PaperStock = 'sky' | 'mint' | 'gold' | 'pink' | 'canary' | 'lilac' | 'white';

export interface ToolGroup {
    id: ToolGroupId;
    name: string;
    stock: PaperStock;
    tools: ToolId[];
}

/** Where the work happens. Shown to the user, so it has to be true. */
export type ToolRunsOn =
    /** The file never leaves the device. */
    | 'device'
    /** A web page address is sent to our server, never a file. */
    | 'server-url'
    /** On the device when the browser can, otherwise in the cloud after the user agrees. */
    | 'device-or-cloud';

export interface ToolFaq {
    question: string;
    answer: string;
}

export interface ToolDefinition {
    id: ToolId;
    /** Path without the leading slash. */
    slug: string;
    name: string;
    /** One line for cards and search results. */
    short: string;
    /** One or two sentences under the page heading. */
    lead: string;
    /** `<title>`; the site name is added by the layout. */
    seoTitle: string;
    seoDescription: string;
    /** Words people type when they look for this tool. */
    keywords: string[];
    /** MIME type to extensions, as react-dropzone wants it. */
    accept: Record<string, string[]>;
    /** Plural noun for what goes in: "PDFs", "Word files". */
    inputNoun: string;
    maxFiles: number;
    maxFileSizeMB: number;
    runsOn: ToolRunsOn;
    steps: string[];
    faqs: ToolFaq[];
    /** Suggested next tools once a result is ready. */
    next: ToolId[];
}
