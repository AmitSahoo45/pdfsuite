import type { Browser, Page } from 'puppeteer-core';
import { z } from 'zod';

import { launchBrowser } from '@/lib/server/browser';
import { startGuardedProxy, type GuardedProxy } from '@/lib/server/guardedProxy';
import { readWebAddress, resolvePublic } from '@/lib/server/publicAddress';
import { PublicError, answerError, limitRate, readJson, requireSameOrigin } from '@/lib/server/requests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 90;

const Body = z.object({
    url: z.string().max(2048),
    pageSize: z.enum(['a4', 'letter', 'a3', 'long']),
    landscape: z.boolean(),
    margin: z.enum(['none', 'small', 'normal']),
    screen: z.enum(['desktop', 'tablet', 'phone']),
    look: z.enum(['screen', 'print']),
    hidePopups: z.boolean(),
});

const SCREENS = { desktop: { width: 1280, height: 900 }, tablet: { width: 820, height: 1180 }, phone: { width: 390, height: 844 } };
const MARGINS = { none: '0', small: '10mm', normal: '20mm' };
const MAX_DOWNLOAD = 80 * 1024 * 1024;
const MAX_RUNNING = 2;
/** Time for everything. Less than the function has, so that the visitor gets a message. */
const MAX_SECONDS = maxDuration - 12;
const TOO_SLOW = 'This page took too long to load. Try again, or save it from your browser with Print.';
let running = 0;

/** Pictures that load late only appear once someone scrolls to them. */
const scrollThrough = (page: Page) => page.evaluate(async () => {
    const step = Math.max(400, window.innerHeight * 0.8);
    const limit = Math.min(document.documentElement.scrollHeight, 40_000);
    for (let top = 0; top < limit; top += step) {
        window.scrollTo(0, top);
        await new Promise((done) => setTimeout(done, 60));
    }
    window.scrollTo(0, 0);
    await Promise.race([
        Promise.all([...document.images].filter((image) => !image.complete).map((image) => new Promise((done) => { image.onload = done; image.onerror = done; }))),
        new Promise((done) => setTimeout(done, 5000)),
    ]);
});

/** Takes away cookie questions and other layers that cover the text. Bars at the top become normal content. */
const clearPopups = (page: Page) => page.evaluate(() => {
    const names = /cookie|consent|gdpr|onetrust|didomi|cmp-|newsletter|subscribe|paywall-overlay|chat-widget|intercom/i;
    for (const node of document.body.querySelectorAll<HTMLElement>('*')) {
        const { position } = getComputedStyle(node);
        if (position !== 'fixed' && position !== 'sticky') continue;
        const box = node.getBoundingClientRect();
        const covers = box.height > window.innerHeight * 0.6 && box.width > window.innerWidth * 0.6 && (node.innerText?.length ?? 0) < 4000;
        if (names.test(`${node.id} ${typeof node.className === 'string' ? node.className : ''} ${node.getAttribute('aria-label') ?? ''}`) || node.getAttribute('role') === 'dialog' || (position === 'fixed' && (covers || box.bottom > window.innerHeight - 4))) node.style.setProperty('display', 'none', 'important');
        else node.style.setProperty('position', position === 'fixed' ? 'absolute' : 'static', 'important');
    }
    for (const node of [document.documentElement, document.body]) { node.style.setProperty('overflow', 'visible', 'important'); node.style.setProperty('height', 'auto', 'important'); }
});

const explain = (error: unknown, proxy: GuardedProxy | null): PublicError => {
    if (error instanceof PublicError) return error;
    const text = error instanceof Error ? error.message : '';
    if (proxy?.spent()) return new PublicError('This page loads more than 80 MB. It is too large to save here.', 422);
    if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/.test(text)) return new PublicError('No site was found at this address. Check the spelling.', 422);
    if (/ERR_TUNNEL|ERR_PROXY|ERR_CONNECTION|ERR_EMPTY/.test(text)) return new PublicError('This site could not be reached. It may be down, or it may be private.', 422);
    if (/ERR_CERT|ERR_SSL/.test(text)) return new PublicError('This site has a problem with its security certificate, so it was not opened.', 422);
    if (/ERR_TOO_MANY_REDIRECTS/.test(text)) return new PublicError('This site keeps sending visitors in a circle, so it could not be opened.', 422);
    if (/ERR_ABORTED/.test(text)) return new PublicError('This address leads to a file, not to a web page.', 422);
    if (/timeout|timed out/i.test(text)) return new PublicError(TOO_SLOW, 504);
    // Only the kind of error: the message holds the address, which is never stored.
    console.error('HTML to PDF failed:', /net::\w+/.exec(text)?.[0] ?? (error instanceof Error ? error.name : 'unknown'));
    return new PublicError('This page could not be saved. Try again, or save it from your browser with Print.', 502);
};

export const POST = async (request: Request): Promise<Response> => {
    let browser: Browser | null = null;
    let proxy: GuardedProxy | null = null;
    let counted = false;
    let late = false;
    let timer: NodeJS.Timeout | undefined;
    const stop = () => { void browser?.close().catch(() => { }); };
    try {
        requireSameOrigin(request);
        const body = Body.safeParse(await readJson(request, 8000));
        if (!body.success) throw new PublicError('Some settings are not valid.');
        const options = body.data;
        const url = readWebAddress(options.url);
        if (!url) throw new PublicError('Type the address of a public web page, such as example.com.', 422);
        limitRate(request, 'web', 12);
        if (running >= MAX_RUNNING) throw new PublicError('Many pages are being saved right now. Try again in a minute.', 503);
        running += 1;
        counted = true;
        await resolvePublic(url.hostname).catch((error: NodeJS.ErrnoException) => {
            throw error.code ? new PublicError('No site was found at this address. Check the spelling.', 422) : new PublicError('Only pages on the public internet can be saved.', 422);
        });

        proxy = await startGuardedProxy(MAX_DOWNLOAD);
        timer = setTimeout(() => { late = true; stop(); }, MAX_SECONDS * 1000);
        request.signal.addEventListener('abort', stop);
        browser = await launchBrowser(proxy.port);
        // The visitor may have left while Chrome started.
        if (request.signal.aborted) throw new PublicError('Stopped.', 499);
        const page = await browser.newPage();
        page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => { }); });
        await page.setViewport({ ...SCREENS[options.screen], deviceScaleFactor: 1, isMobile: options.screen === 'phone' });
        await page.emulateMediaType(options.look);
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }]);
        const answer = await page.goto(url.href, { waitUntil: 'load', timeout: 40_000 });
        if (!answer) throw new PublicError('This address does not lead to a page.', 422);
        if (!answer.ok() && answer.status() !== 304) throw new PublicError(answer.status() === 404 ? 'The site says that this page does not exist.' : `The site refused to show this page (${answer.status()}). Pages that need a sign-in cannot be saved here.`, 422);
        const type = answer.headers()['content-type'] ?? 'text/html';
        if (!/html|xml|text\/plain|image\//i.test(type)) throw new PublicError('This address leads to a file, not to a web page.', 422);
        await page.waitForNetworkIdle({ idleTime: 500, timeout: 6000 }).catch(() => { /* some pages never rest */ });
        await scrollThrough(page);
        if (options.hidePopups) await clearPopups(page);
        await page.evaluate(() => document.fonts.ready.then(() => null));

        const margin = MARGINS[options.margin];
        const { width } = SCREENS[options.screen];
        const shared = { printBackground: true, margin: { top: margin, right: margin, bottom: margin, left: margin }, timeout: 40_000 };
        let pdf: Uint8Array;
        if (options.pageSize === 'long') {
            // A PDF page can be at most 200 inches long, which is 19200 px.
            const height = Math.min(19_100, await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)) + 80);
            pdf = await page.pdf({ ...shared, width: `${width}px`, height: `${height}px`, margin: undefined });
        } else {
            // Wide layouts are made smaller, so the page looks as it does on the chosen screen.
            const paper = { a4: [794, 1123], letter: [816, 1056], a3: [1123, 1587] }[options.pageSize];
            const room = paper[options.landscape ? 1 : 0] - ({ none: 0, small: 76, normal: 151 }[options.margin]);
            pdf = await page.pdf({ ...shared, format: options.pageSize, landscape: options.landscape, scale: Math.min(1, Math.max(0.1, room / width)) });
        }
        const title = (await page.title()).replace(/\s+/g, ' ').trim().slice(0, 120).toWellFormed() || url.hostname;
        // Sent in pieces: an answer in one piece may not be larger than 4.5 MB.
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                for (let at = 0; at < pdf.length; at += 262_144) controller.enqueue(pdf.subarray(at, at + 262_144));
                controller.close();
            },
        });
        return new Response(stream, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Page-Title': encodeURIComponent(title) } });
    } catch (error) {
        const reason = late ? new PublicError(TOO_SLOW, 504) : request.signal.aborted ? new PublicError('Stopped.', 499) : explain(error, proxy);
        return answerError(reason, 'This page could not be saved.');
    } finally {
        clearTimeout(timer);
        if (counted) running -= 1;
        await browser?.close().catch(() => { });
        proxy?.close();
    }
};
