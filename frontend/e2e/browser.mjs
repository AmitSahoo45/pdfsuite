import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

export const BASE = process.env.BASE_URL ?? 'http://localhost:3111';

const CHROME = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((path) => path && existsSync(path));

/** SHARE_URL opens a protected Vercel preview: its cookie then holds for the whole browser. */
export const launch = async () => {
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 600_000, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    if (process.env.SHARE_URL) {
        const page = await browser.newPage();
        await page.goto(process.env.SHARE_URL, { waitUntil: 'load', timeout: 60_000 });
        await page.close();
    }
    return browser;
};

/** Vercel adds its toolbar to previews, and the app's own security policy blocks it. */
const isToolbar = (text) => text.includes('https://vercel.live/');

/** Opens a page and collects everything that went wrong on it. A window of its own, because a background tab is hidden and draws nothing. */
export const open = async (browser, path, { width = 1360, height = 900, dark = false, start } = {}) => {
    const page = await browser.newPage({ type: 'window' });
    await page.setViewport({ width, height });
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
    if (start) await page.evaluateOnNewDocument(start);
    page.problems = [];
    page.on('pageerror', (error) => page.problems.push(`error: ${error.message}`));
    page.on('console', (message) => { if (message.type() === 'error' && !isToolbar(message.text())) page.problems.push(`console: ${message.text()}`); });
    page.on('requestfailed', (request) => { if (!/ERR_ABORTED/.test(request.failure()?.errorText ?? '') && !isToolbar(request.url())) page.problems.push(`request: ${request.url()} ${request.failure()?.errorText}`); });
    await page.goto(`${BASE}/${path.replace(/^\//, '')}`, { waitUntil: 'networkidle2', timeout: 60_000 });
    return page;
};

export const addFiles = async (page, files) => {
    const input = await page.waitForSelector('#main input[type=file]');
    await input.uploadFile(...files);
};

/** The button with this text, once it can be pressed. */
export const button = (page, text, timeout = 60_000) => page.waitForFunction((wanted) =>
    [...document.querySelectorAll('button, a, label')].find((node) => node.textContent.trim() === wanted && !node.disabled && node.offsetParent), { timeout }, text);

export const press = async (page, text, timeout) => { await (await button(page, text, timeout)).asElement().click(); };

/** Waits for the result or for an error message. */
export const result = async (page, timeout = 300_000) => {
    const handle = await page.waitForFunction(() => {
        const heading = [...document.querySelectorAll('h2')].find((node) => /ready$/.test(node.textContent));
        if (heading) return { ok: true, title: heading.textContent };
        const alert = document.querySelector('#main [role=alert]');
        return alert ? { ok: false, title: alert.textContent } : null;
    }, { timeout, polling: 200 });
    const state = await handle.jsonValue();
    if (!state.ok) return state;
    const files = await page.evaluate(async () => Promise.all([...document.querySelectorAll('a[download]')].map(async (link) => {
        const bytes = new Uint8Array(await (await fetch(link.href)).arrayBuffer());
        let text = '';
        for (let index = 0; index < bytes.length; index += 32_768) text += String.fromCharCode(...bytes.subarray(index, index + 32_768));
        return { name: link.download, base64: btoa(text) };
    })));
    return { ...state, facts: await page.$$eval('#main dl dt', (nodes) => nodes.map((node) => `${node.textContent} ${node.nextSibling?.textContent}`)), files: files.map(({ name, base64 }) => ({ name, bytes: Buffer.from(base64, 'base64') })) };
};
