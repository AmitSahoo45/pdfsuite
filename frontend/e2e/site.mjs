// Checks the pages around the tools: node e2e/site.mjs [name]... (the app must be running at BASE_URL)
import { copyFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { BASE, addFiles, button, launch, open, press, result } from './browser.mjs';
import { makeFixtures } from './fixtures.mjs';

const only = process.argv.slice(2);
const f = await makeFixtures();
const expect = (value, message) => { if (!value) throw new Error(message); };
const goesTo = (page, path) => page.waitForFunction((wanted) => location.pathname === wanted, { timeout: 120_000 }, path);

/** What Chrome writes into a PDF with masks and with gradients that pdf.js cannot draw by itself. */
const PRINTED = `<!doctype html><style>
    @page { margin: 0; size: 400px 300px } body { margin: 0; background: white } div { position: absolute; width: 160px; height: 100px }
</style>
<div style="left:20px;top:20px;background:linear-gradient(rgba(0,0,255,0),blue)"></div>
<div style="left:220px;top:20px;background:repeating-linear-gradient(90deg,red 0 20px,yellow 20px 40px)"></div>
<div style="left:20px;top:160px;background:green;mask:url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22160%22 height=%22100%22%3E%3Ccircle cx=%2280%22 cy=%2250%22 r=%2240%22/%3E%3C/svg%3E')"></div>
<div style="left:220px;top:160px;font:bold 90px Arial;background:linear-gradient(90deg,red,blue);background-clip:text;color:transparent">IOI</div>`;

/** The share of a picture that has other colours than Chrome shows. `picture` finds it on the page. */
const unlike = (page, screen, picture, file) => page.evaluate(async (wanted, find, bytes) => {
    const read = (image) => {
        const pen = new OffscreenCanvas(400, 300).getContext('2d');
        pen.drawImage(image, 0, 0, 400, 300);
        return pen.getImageData(0, 0, 400, 300).data;
    };
    const decode = (list) => createImageBitmap(new Blob([new Uint8Array(list)]));
    const [one, other] = [read(await decode(wanted)), read(bytes ? await decode(bytes) : document.querySelector(find))];
    let count = 0;
    for (let at = 0; at < one.length; at += 4) if ([0, 1, 2].some((channel) => Math.abs(one[at + channel] - other[at + channel]) > 60)) count += 1;
    return count / (one.length / 4);
}, [...screen], picture, file && [...file]);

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
    'tool finder': async (browser) => {
        const page = await open(browser, '');
        await page.keyboard.down('Control');
        await page.keyboard.press('k');
        await page.keyboard.up('Control');
        await page.waitForSelector('dialog[open]');
        await page.keyboard.type('smaller');
        await page.waitForFunction(() => document.querySelector('dialog [aria-selected=true]')?.textContent.startsWith('Compress PDF'));
        await page.keyboard.press('Enter');
        await goesTo(page, '/compress-pdf');
        return page;
    },
    'home search': async (browser) => {
        const page = await open(browser, '');
        await page.type('#main input[type=search]', 'smaller');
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
    'a page that asks for code which is gone loads itself again': async (browser) => {
        const page = await open(browser, '');
        await new Promise((done) => setTimeout(done, 3000));
        // What a tab meets that was open while a new version came out.
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        let missing = 0;
        page.on('request', (request) => {
            if (missing > 0 || !request.url().includes('/_next/static/chunks/')) { void request.continue(); return; }
            missing += 1;
            void request.respond({ status: 404, contentType: 'text/plain', body: 'gone' });
        });
        await page.$eval('#main a[href="/organize-pdf"]', (link) => link.click());
        await goesTo(page, '/organize-pdf');
        await page.waitForFunction(() => performance.getEntriesByType('navigation')[0].name.endsWith('/organize-pdf') && document.querySelector('#main input[type=file]'), { timeout: 30_000 });
        expect(missing === 1, 'nothing was missing');
        page.problems.length = 0;
        return page;
    },
    'another file in a tool for one file starts afresh': async (browser) => {
        const page = await open(browser, 'redact-pdf');
        await addFiles(page, [f.report]);
        const search = await page.waitForSelector('#main textarea');
        await search.type('Permits');
        await addFiles(page, [f.report2]);
        await page.waitForFunction(() => document.querySelector('#main textarea')?.value === '', { timeout: 20_000 });
        return page;
    },
    'a file that was deleted after it was added is explained': async (browser) => {
        const page = await open(browser, 'compress-pdf');
        const path = join(dirname(f.report), 'soon-gone.pdf');
        copyFileSync(f.report, path);
        await addFiles(page, [path]);
        await page.waitForSelector('#main img');
        unlinkSync(path);
        await press(page, 'Compress PDF');
        const { ok, title } = await result(page);
        expect(!ok && title.includes('add it again'), `the message should say what to do, not: ${title}`);
        return page;
    },
    'scans are decoded by the browser and drawn without the graphics card': async (browser) => {
        const page = await open(browser, 'organize-pdf');
        await addFiles(page, [f.scans]);
        // With its own decoder, pdf.js takes 2 to 3 s for each of these 8 pages.
        await page.waitForFunction(() => document.querySelectorAll('#main canvas.drawn').length === 8, { timeout: 8000, polling: 100 }).catch(() => { throw new Error('the pages took longer than 8 s'); });
        const pages = await page.$$eval('#main canvas.drawn', (all) => all.map((canvas) => {
            const pen = canvas.getContext('2d');
            return { plain: pen.getContextAttributes().willReadFrequently, color: [...pen.getImageData(canvas.width * 0.1, canvas.height * 0.07, 1, 1).data] };
        }));
        for (const { plain, color } of pages) {
            expect(plain, 'the pages are kept on the graphics card');
            expect([230, 120, 20].every((value, at) => Math.abs(color[at] - value) < 12), `the orange field is ${color}`);
        }
        return page;
    },
    'masks and gradients look as they do in Chrome': async (browser) => {
        const web = await browser.newPage();
        await web.setViewport({ width: 400, height: 300 });
        await web.setContent(PRINTED);
        const screen = await web.screenshot();
        const path = join(dirname(f.report), 'printed.pdf');
        await web.pdf({ path, printBackground: true, preferCSSPageSize: true });
        await web.close();

        const shown = await open(browser, 'organize-pdf');
        await addFiles(shown, [path]);
        await shown.waitForSelector('#main canvas.drawn', { timeout: 20_000 });
        const onPage = await unlike(shown, screen, '#main canvas.drawn');
        expect(onPage < 0.05, `${Math.round(onPage * 100)}% of the page look different`);
        expect(shown.problems.length === 0, shown.problems.join(', '));
        await shown.close();

        const page = await open(browser, 'pdf-to-jpg');
        await addFiles(page, [path]);
        await press(page, 'Convert to images');
        const { ok, title, files } = await result(page);
        expect(ok, title);
        const inPicture = await unlike(page, screen, null, files[0].bytes);
        expect(inPicture < 0.05, `${Math.round(inPicture * 100)}% of the picture look different`);
        console.log(`   page ${(onPage * 100).toFixed(1)}%, picture ${(inPicture * 100).toFixed(1)}%`);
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
