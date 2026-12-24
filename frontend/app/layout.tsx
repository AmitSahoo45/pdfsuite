import type { Metadata, Viewport } from 'next';
import { Atkinson_Hyperlegible_Next } from 'next/font/google';
import localFont from 'next/font/local';
import { Toaster } from 'react-hot-toast';

import AppHelper from '@/components/site/AppHelper';
import CommandPalette from '@/components/site/CommandPalette';
import Footer from '@/components/site/Footer';
import Header from '@/components/site/Header';
import { THEME_SCRIPT } from '@/components/site/themeScript';
import { ANNOUNCER_ID } from '@/lib/announce';
import { SITE_CARD, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/site';

import './globals.css';

// Anek Latin with only the widths and weights that headings use, which makes it 40 KB instead of 104 KB.
// To use others, take the font from Google Fonts and cut it again (pip install fonttools brotli):
// fonttools varLib.instancer AnekLatin.ttf wdth=112:118 wght=700:800 -o cut.ttf
// pyftsubset cut.ttf --unicodes=U+0020-024F,U+2010-2044,U+20AC,U+2122,U+2190-2193,U+2212 --flavor=woff2
const heading = localFont({
    src: './fonts/AnekLatin-Headings.woff2',
    variable: '--font-heading',
    weight: '700 800',
    display: 'swap',
});

const text = Atkinson_Hyperlegible_Next({
    variable: '--font-text',
    // Letters of other languages are fetched when a page has some.
    subsets: ['latin'],
    // Next has no measurements of this font to adjust a system font with.
    adjustFontFallback: false,
    fallback: ['Verdana', 'system-ui', 'sans-serif'],
    display: 'swap',
});

export const viewport: Viewport = {
    width: 'device-width',
    initialScale: 1,
    themeColor: [
        { media: '(prefers-color-scheme: light)', color: '#edf0fa' },
        { media: '(prefers-color-scheme: dark)', color: '#060c3b' },
    ],
};

export const metadata: Metadata = {
    metadataBase: new URL(SITE_URL),
    title: { default: SITE_TITLE, template: `%s | ${SITE_NAME}` },
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    appleWebApp: { capable: true, title: SITE_NAME },
    openGraph: {
        type: 'website',
        locale: 'en_US',
        siteName: SITE_NAME,
        title: SITE_TITLE,
        description: SITE_DESCRIPTION,
        images: [SITE_CARD],
    },
    twitter: { card: 'summary_large_image', title: SITE_TITLE, description: SITE_DESCRIPTION, images: [SITE_CARD] },
    robots: {
        index: true,
        follow: true,
        googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 },
    },
};

const RootLayout = ({ children }: Readonly<{ children: React.ReactNode }>) => (
    <html lang="en" className={`${heading.variable} ${text.variable}`} suppressHydrationWarning>
        <head>
            <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        </head>
        <body className="flex min-h-dvh flex-col font-sans antialiased">
            <Header />
            <main id="main" className="flex-1">{children}</main>
            <Footer />
            <CommandPalette />
            <AppHelper />
            <p id={ANNOUNCER_ID} role="status" className="sr-only" />
            <Toaster
                position="top-center"
                // Below the header. At the bottom of a phone they would cover the main button.
                containerStyle={{ top: 76 }}
                toastOptions={{
                    style: { background: 'var(--ink)', color: 'var(--desk)', borderRadius: 6, border: '1px solid transparent', boxShadow: 'none', maxWidth: 480 },
                    iconTheme: { primary: 'var(--desk)', secondary: 'var(--ink)' },
                }}
            />
        </body>
    </html>
);

export default RootLayout;
