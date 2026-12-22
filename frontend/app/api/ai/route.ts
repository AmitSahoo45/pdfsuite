import { isCloudReady } from '@/lib/server/ai';

export const dynamic = 'force-dynamic';

/** Tells the pages whether they may offer the cloud. */
export const GET = (): Response => Response.json({ cloud: isCloudReady() }, { headers: { 'Cache-Control': 'no-store' } });
