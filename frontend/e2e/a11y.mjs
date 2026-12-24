// Accessibility (axe, WCAG 2.2 AA) and sideways scrolling of every page, light and dark, wide and narrow,
// empty and with a file: node e2e/a11y.mjs [path]... (the app must be running at BASE_URL)
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import { BASE, addFiles, launch, open } from './browser.mjs';
import { makeFixtures } from './fixtures.mjs';

const axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const only = process.argv.slice(2);
const paths = [...(await (await fetch(`${BASE}/sitemap.xml`)).text()).matchAll(/<loc>https?:\/\/[^/<]+(\/[^<]*)?<\/loc>/g)].map(([, path]) => (path ?? '').slice(1)).concat('offline', 'no-such-page');
const f = await makeFixtures();
const pictures = new Set(['image-to-pdf', 'scan-to-pdf']);
const noFile = /^(html-to-pdf|privacy|licenses|offline|no-such-page|word-to-pdf|excel-to-pdf|powerpoint-to-pdf)$/;

const check = async (page) => {
    await page.evaluate(axe);
    const { violations } = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }));
    const found = violations.map(({ id, help, nodes }) => `${id}: ${help} (${nodes.length}) ${nodes.slice(0, 2).map(({ target, any }) => `${target.join(' ')} ${any[0]?.message ?? ''}`).join(' | ')}`);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (sideways > 0) found.push(`scrolls sideways by ${sideways} px`);
    return found;
};

/** Until nothing has changed for half a second. A colour on its way to another one would be measured as too pale. */
const settled = (page) => page.evaluate(() => new Promise((done) => {
    const started = performance.now();
    let last = started;
    const watch = new MutationObserver(() => { last = performance.now(); });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
    const timer = setInterval(() => {
        if (performance.now() - last < 500 && performance.now() - started < 10_000) return;
        clearInterval(timer);
        watch.disconnect();
        done();
    }, 100);
}));

const browser = await launch();
const queue = paths.filter((path) => only.length === 0 || only.includes(path));
const total = queue.length;
let failed = 0;

const checkPath = async (path) => {
    for (const [look, options] of [['wide, light', {}], ['narrow, dark', { width: 360, height: 780, dark: true }]]) {
        const page = await open(browser, path, options);
        const states = [['empty', await check(page)]];
        if (!noFile.test(path)) {
            await addFiles(page, path === 'compare-pdf' ? [f.report, f.report2] : [pictures.has(path) ? f.photo : f.report]);
            await new Promise((done) => setTimeout(done, 2500));
            await settled(page);
            states.push(['with a file', await check(page)]);
        }
        for (const [state, found] of states) {
            if (found.length === 0) continue;
            failed += 1;
            console.log(`FAIL  /${path} (${look}, ${state})\n      ${found.join('\n      ')}`);
        }
        await page.close();
    }
};

// Three pages at once.
await Promise.all([1, 2, 3].map(async () => {
    while (queue.length > 0) await checkPath(queue.shift());
}));
await browser.close();
if (total === 0) console.log('No such page');
else console.log(failed ? `${failed} states with problems` : `${total} pages passed`);
process.exit(failed || total === 0 ? 1 : 0);
