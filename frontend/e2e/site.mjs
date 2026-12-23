// Checks the pages around the tools: node e2e/site.mjs [name]... (the app must be running at BASE_URL)
import { PDFDocument } from '@cantoo/pdf-lib';
import { BASE, addFiles, button, launch, open, press, result } from './browser.mjs';
import { makeFixtures } from './fixtures.mjs';

const only = process.argv.slice(2);
const f = await makeFixtures();
const expect = (value, message) => { if (!value) throw new Error(message); };
const goesTo = (page, path) => page.waitForFunction((wanted) => location.pathname === wanted, { timeout: 120_000 }, path);

const CASES = {
    'home suggests tools and hands the file over': async (browser) => {
        const page = await open(browser, '');
        await addFiles(page, [f.scan]);
        const first = await page.waitForSelector('#main div.sheet-fold li button', { timeout: 60_000 });
        expect((await first.evaluate((node) => node.textContent)).includes('OCR PDF'), 'a scan should start with OCR');
        await first.click();
        await goesTo(page, '/ocr-pdf');
        await button(page, 'Read the text');
        return page;
    },
    'home search': async (browser) => {
        const page = await open(browser, '');
        await page.keyboard.press('/');
        await page.keyboard.type('smaller');
        await page.waitForFunction(() => document.querySelector('#main li h2')?.textContent === 'Compress PDF');
        await page.keyboard.press('Enter');
        await goesTo(page, '/compress-pdf');
        return page;
    },
    'workflow from a preset': async (browser) => {
        const page = await open(browser, 'workflows?start=mail');
        await addFiles(page, [f.report, f.report2]);
        await press(page, 'Run the workflow');
        const { ok, title, files } = await result(page);
        expect(ok, title);
        expect(files.length === 1 && (await PDFDocument.load(files[0].bytes)).getPageCount() === 6, 'the files were not joined');
        return page;
    },
    'own workflow is kept without its password': async (browser) => {
        const page = await open(browser, 'workflows');
        await press(page, 'Rotate PDF');
        await press(page, 'Add a step');
        await press(page, 'Protect PDF');
        await (await page.waitForSelector('#main input[type=password]')).type('hunter22');
        await (await page.waitForSelector('#main input[placeholder^="For example: Monthly"]')).type('Turn and lock');
        await press(page, 'Save on this device');
        await button(page, 'Save changes');
        const stored = await page.evaluate(() => localStorage.getItem('pdfsuite:workflows'));
        expect(!stored.includes('hunter22'), 'the password was saved');
        await page.reload({ waitUntil: 'networkidle2' });
        await page.waitForFunction(() => document.querySelector('#main').textContent.includes('Turn and lock'));
        return page;
    },
};

const browser = await launch();
let failed = 0;
for (const [name, check] of Object.entries(CASES)) {
    if (only.length > 0 && !only.some((part) => name.includes(part))) continue;
    try {
        const page = await check(browser);
        expect(page.problems.length === 0, page.problems.join('; '));
        await page.close();
        console.log(`ok      ${name}`);
    } catch (error) {
        failed += 1;
        console.log(`FAILED  ${name}: ${error.message}`);
    }
}
await browser.close();
console.log(`${BASE}: ${failed} failed`);
process.exitCode = failed ? 1 : 0;
