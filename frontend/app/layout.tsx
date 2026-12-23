import type { Metadata, Viewport } from 'next';
import { Anek_Latin, Atkinson_Hyperlegible_Next } from 'next/font/google';
import { Toaster } from 'react-hot-toast';

import AppHelper from '@/components/site/AppHelper';
import CommandPalette from '@/components/site/CommandPalette';
import Footer from '@/components/site/Footer';
import Header from '@/components/site/Header';
import { THEME_SCRIPT } from '@/components/site/themeScript';
import { SITE_CARD, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/site';

import './globals.css';

const heading = Anek_Latin({
    variable: '--font-heading',
    subsets: ['latin'],
    axes: ['wdth'],
    display: 'swap',
});

const text = Atkinson_Hyperlegible_Next({
    variable: '--font-text',
    subsets: ['latin', 'latin-ext'],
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
            <Toaster
                position="bottom-center"
                toastOptions={{
                    style: { background: 'var(--ink)', color: 'var(--desk)', borderRadius: 6, boxShadow: 'none', maxWidth: 480 },
                    iconTheme: { primary: 'var(--desk)', secondary: 'var(--ink)' },
                }}
            />
        </body>
    </html>
);

export default RootLayout;
