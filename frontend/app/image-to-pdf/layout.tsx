import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
    title: 'JPG to PDF',
    description:
        'Convert JPG, PNG, TIFF, WebP, GIF, BMP, and AVIF images to PDF in your browser. Adjust page size, orientation, margins, and order without uploading files.',
};

export default function ImageToPdfLayout({
    children,
}: Readonly<{
    children: ReactNode;
}>) {
    return children;
}
