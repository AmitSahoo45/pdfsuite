import { existsSync } from 'node:fs';

import puppeteer, { type Browser } from 'puppeteer-core';

import { writeFontSettings } from './fonts';

const LOCAL = [
    process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
];

/** A page can keep Chrome so busy that it never answers. */
const PATIENCE = { protocolTimeout: 60_000 };

/** All that Chrome needs of the settings of the server. The others are keys, and the pages that it opens belong to strangers. */
const FOR_CHROME = ['PATH', 'LD_LIBRARY_PATH', 'FONTCONFIG_PATH', 'HOME', 'TMPDIR', 'LANG', 'TZ'];

/** Starts a browser that can reach the network only through the guarded proxy. */
export const launchBrowser = async (proxyPort: number): Promise<Browser> => {
    const guard = [
        `--proxy-server=http://127.0.0.1:${proxyPort}`,
        // Without this, Chrome would open addresses on this machine directly.
        '--proxy-bypass-list=<-loopback>',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--disable-quic',
        '--disable-background-networking',
        '--disable-extensions',
        // Half of the known attacks on Chrome go through its compiler for JavaScript. Without it, pages are saved just as fast.
        '--js-flags=--jitless',
    ];
    if (process.env.VERCEL) {
        const { default: chromium } = await import('@sparticuz/chromium');
        chromium.setGraphicsMode = false;
        const executablePath = await chromium.executablePath();
        return puppeteer.launch({
            ...PATIENCE,
            args: [...await puppeteer.defaultArgs({ args: chromium.args, headless: 'shell' }), ...guard],
            env: { ...Object.fromEntries(FOR_CHROME.map((name) => [name, process.env[name]])), FONTCONFIG_FILE: writeFontSettings() },
            executablePath, headless: 'shell',
        });
    }
    const executablePath = LOCAL.find((path) => path && existsSync(path));
    if (!executablePath) throw new Error('No Chrome found. Set CHROME_PATH.');
    return puppeteer.launch({ ...PATIENCE, args: guard, executablePath, headless: true });
};
