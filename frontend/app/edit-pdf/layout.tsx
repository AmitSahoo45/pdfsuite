import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
    title: 'Edit PDF',
    description:
        'Add text, images, shapes, highlights, whiteout, and drawings to a PDF in your browser. Files stay on your device.',
};

export default function EditPdfLayoutRoute({
    children,
}: Readonly<{
    children: ReactNode;
}>) {
    return children;
}
