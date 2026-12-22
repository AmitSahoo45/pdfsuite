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

const browser = await launch();
let failed = 0;
for (const path of paths) {
    if (only.length > 0 && !only.includes(path)) continue;
    for (const [look, options] of [['wide, light', {}], ['narrow, dark', { width: 360, height: 780, dark: true }]]) {
        const page = await open(browser, path, options);
        const states = [['empty', await check(page)]];
        if (!noFile.test(path)) {
            await addFiles(page, path === 'compare-pdf' ? [f.report, f.report2] : [pictures.has(path) ? f.photo : f.report]);
            await new Promise((done) => setTimeout(done, 2500));
            states.push(['with a file', await check(page)]);
        }
        for (const [state, found] of states) {
            if (found.length === 0) continue;
            failed += 1;
            console.log(`FAIL  /${path} (${look}, ${state})\n      ${found.join('\n      ')}`);
        }
        await page.close();
    }
}
await browser.close();
console.log(failed ? `${failed} states with problems` : `${paths.length} pages passed`);
process.exit(failed ? 1 : 0);
