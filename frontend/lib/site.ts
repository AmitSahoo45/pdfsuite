/** Absolute address used for canonical links, the sitemap and social cards. */
const resolveSiteUrl = (): string => {
    const explicit = process.env.NEXT_PUBLIC_SITE_URL;
    if (explicit) return explicit.replace(/\/+$/, '');

    const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    if (production) return `https://${production}`;

    return 'http://localhost:3000';
};

export const SITE_URL = resolveSiteUrl();
export const SITE_NAME = 'PDFSuite';
export const SITE_TITLE = 'PDFSuite: PDF tools that run on your own device';
export const SITE_DESCRIPTION =
    'Merge, split, compress, convert, edit, sign and redact PDFs in your browser. Files stay on your device. Free, no account, works offline.';
/** Picture for links in chats and social networks. Made by scripts/brand.mjs. */
export const SITE_CARD = { url: '/og/home.png', width: 1200, height: 630, alt: 'PDFSuite: Every PDF tool. Your files stay put.' };
