import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { fontkit } from '@/lib/fontkit';
import { launchBrowser } from '@/lib/server/browser';
import nextConfig from '@/next.config';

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

    it('runs the scripts of strangers without the compiler for JavaScript', async () => {
        vi.stubEnv('VERCEL', '1');
        await launchBrowser(1234);
        expect(started.at(-1)?.args.findLast((flag) => flag.startsWith('--js-flags='))).toBe('--js-flags=--jitless');
    });

    it('has a font for all that pages are likely to show', async () => {
        const letters = 'Ελληνικά Русский Tiếng Việt हिन्दी বাংলা ਪੰਜਾਬੀ ગુજરાતી ଓଡ଼ିଆ தமிழ் తెలుగు ಕನ್ನಡ മലയാളം සිංහල العربية اردو עברית ไทย ລາວ ខ្មែរ မြန်မာ ქართული Հայերեն አማርኛ 简体 繁體 日本語 ひらがな 한국어'
            + '₹€£¥ ←↑→↓⇒➜ ✓✔✗✕☐☑ ★☆♥❤ ■□▲▼►●○◆ ⌘⌥⇧⏎☰⋮⋯ ∑∏√∞≈≠≤≥∫∂∈∉⊂∪∀∃ℝ𝑥 │├└─█░ ⚠ℹ☎✉☀ 😀🚀👍🎉🇮🇳';
        vi.stubEnv('VERCEL', '1');
        await launchBrowser(1234);
        const settings = readFileSync(started.at(-1)?.env?.FONTCONFIG_FILE ?? '', 'utf8');
        const folders = Array.from(settings.matchAll(/<dir>(.+?)<\/dir>/g), ([, folder]) => path.resolve(folder) + path.sep);
        // The function has only the files that this list names.
        const files = Object.values(nextConfig.outputFileTracingIncludes ?? {}).flat().flatMap((pattern) => globSync(pattern)).filter((file) => file.endsWith('.ttf')).map((file) => path.resolve(file));
        expect(files.filter((file) => !folders.some((folder) => file.startsWith(folder)))).toEqual([]);
        const fonts = files.map((file) => fontkit.create(readFileSync(file)));
        expect([...letters].filter((letter) => !fonts.some((font) => font.hasGlyphForCodePoint(letter.codePointAt(0)!)))).toEqual([]);
        for (const [, name] of settings.matchAll(/<prefer><family>(.+?)<\/family>/g)) expect(fonts.map(({ familyName }) => familyName)).toContain(name);
    });
});
