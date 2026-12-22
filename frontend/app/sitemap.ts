import type { MetadataRoute } from 'next';

import { TOOL_LIST, toolPath } from '@/constants/tools';
import { SITE_URL } from '@/lib/site';

const sitemap = (): MetadataRoute.Sitemap => [
    { url: SITE_URL, priority: 1 },
    ...TOOL_LIST.map(({ id }) => ({ url: `${SITE_URL}${toolPath(id)}`, priority: 0.8 })),
    { url: `${SITE_URL}/workflows`, priority: 0.8 },
    { url: `${SITE_URL}/privacy`, priority: 0.3 },
    { url: `${SITE_URL}/licenses`, priority: 0.1 },
];

export default sitemap;
