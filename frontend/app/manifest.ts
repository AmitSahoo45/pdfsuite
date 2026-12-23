import type { MetadataRoute } from 'next';

import { TOOLS, toolPath } from '@/constants/tools';
import { SITE_DESCRIPTION, SITE_NAME } from '@/lib/site';
import type { ToolId } from '@/types/tool';

const SHORTCUTS: ToolId[] = ['merge', 'compress', 'edit', 'sign'];
const OPENS = {
    'application/pdf': ['.pdf'],
    'image/jpeg': ['.jpg', '.jpeg'],
    'image/png': ['.png'],
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
};

const manifest = (): MetadataRoute.Manifest => ({
    id: '/',
    name: SITE_NAME,
    short_name: SITE_NAME,
    description: SITE_DESCRIPTION,
    start_url: '/',
    display: 'standalone',
    background_color: '#edf0fa',
    theme_color: '#edf0fa',
    categories: ['productivity', 'utilities'],
    icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: SHORTCUTS.map((id) => ({ name: TOOLS[id].name, url: toolPath(id), icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] })),
    // "Open with" on a computer, and the share menu of a phone. Both end up on the home page.
    file_handlers: [{ action: '/', accept: OPENS }],
    share_target: { action: '/open', method: 'post', enctype: 'multipart/form-data', params: { files: [{ name: 'files', accept: Object.keys(OPENS) }] } },
});

export default manifest;
