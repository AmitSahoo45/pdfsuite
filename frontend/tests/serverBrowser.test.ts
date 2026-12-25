import { afterEach, describe, expect, it, vi } from 'vitest';

import { launchBrowser } from '@/lib/server/browser';

const started = vi.hoisted(() => [] as { args: string[]; env?: Record<string, string | undefined> }[]);
vi.mock('puppeteer-core', () => ({ default: {
    defaultArgs: async ({ args }: { args: string[] }) => args,
    launch: async (options: (typeof started)[number]) => { started.push(options); },
} }));
vi.mock('@sparticuz/chromium', () => ({ default: {
    args: ['--no-sandbox'],
    // The real one says here where it put its libraries and fonts.
    executablePath: async () => { process.env.LD_LIBRARY_PATH = '/tmp/lib'; process.env.FONTCONFIG_PATH = '/tmp/fonts'; return '/tmp/chromium'; },
} }));

afterEach(() => { vi.unstubAllEnvs(); });

describe('the browser of the server', () => {
    it('gets what it needs to run, and none of the keys of the site', async () => {
        for (const [name, value] of Object.entries({ VERCEL: '1', PATH: '/bin', HOME: '/tmp', LD_LIBRARY_PATH: '', FONTCONFIG_PATH: '', CLAUDE_API_KEY: 'secret-1', KV_REST_API_TOKEN: 'secret-2', SOME_NEW_KEY: 'secret-3' })) vi.stubEnv(name, value);
        await launchBrowser(1234);
        const { args, env } = started[0];
        expect(args).toEqual(expect.arrayContaining(['--no-sandbox', '--proxy-server=http://127.0.0.1:1234']));
        // Without a list of its own, it would get everything.
        expect(env).toMatchObject({ PATH: '/bin', HOME: '/tmp', LD_LIBRARY_PATH: '/tmp/lib', FONTCONFIG_PATH: '/tmp/fonts' });
        expect(JSON.stringify(env)).not.toContain('secret');
    });
});
