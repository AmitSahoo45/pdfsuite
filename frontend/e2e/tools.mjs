// Runs every tool in Chrome with real files: node e2e/tools.mjs [slug]... (the app must be running at BASE_URL)
import { PDFDocument } from '@cantoo/pdf-lib';
import JSZip from 'jszip';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { addFiles, launch, open, press, result } from './browser.mjs';
import { makeFixtures } from './fixtures.mjs';

const only = process.argv.slice(2);
const f = await makeFixtures();

const expect = (value, message) => { if (!value) throw new Error(message); };
const pagesOf = async ({ bytes }) => (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
const textOf = async ({ bytes }, password) => {
    const doc = await getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 }).promise;
    let text = '';
    for (let index = 1; index <= doc.numPages; index += 1) text += ` ${(await (await doc.getPage(index)).getTextContent()).items.map((item) => item.str).join(' ')}`;
    return text;
};
const partOf = async ({ bytes }, path) => (await JSZip.loadAsync(bytes)).file(path).async('string');
const pages = (count) => async ([file]) => expect(await pagesOf(file) === count, `has ${await pagesOf(file)} pages, not ${count}`);
const says = (words, password) => async ([file]) => { const text = (await textOf(file, password)).replace(/\s+/g, ' '); expect(text.includes(words), `does not say "${words}": ${text.slice(0, 200)}`); };
const starts = (bytes) => async ([file]) => expect(file.bytes.subarray(0, bytes.length).equals(Buffer.from(bytes)), `starts with ${file.bytes.subarray(0, 8).toString('hex')}`);
const type = (selector, text) => async (page) => { await page.waitForSelector(selector); await page.type(selector, text); };
/** Drags over the large page, by fractions of it. */
const drag = (from, to) => async (page) => {
    await new Promise((done) => setTimeout(done, 1500));
    const node = (await page.evaluateHandle(() => [...document.querySelectorAll('#main canvas')].sort((a, b) => b.clientWidth - a.clientWidth)[0])).asElement();
    await node.scrollIntoView();
    const box = await node.boundingBox();
    const at = ([x, y]) => [box.x + (box.width * x), box.y + (box.height * y)];
    await page.mouse.move(...at(from));
    await page.mouse.down();
    await page.mouse.move(...at(to), { steps: 6 });
    await page.mouse.up();
};

const CASES = {
    'merge-pdf': { files: [f.report, f.report2], check: pages(6) },
    'split-pdf': { files: [f.report], before: [type('#main input:not([type=file], [type=radio], [type=checkbox], [type=range], [type=color])', '1-2, 3')], check: async (files) => expect(files.length === 2, `made ${files.length} files`) },
    'organize-pdf': { files: [f.report], before: [async (page) => (await page.waitForSelector('button[aria-label="Remove page 1"], button[aria-label="Delete page 1"]')).click()], check: pages(2) },
    'rotate-pdf': { files: [f.report], check: pages(3) },
    'crop-pdf': { files: [f.report], before: [drag([0.2, 0.2], [0.7, 0.7])], check: pages(3) },
    'page-numbers': { files: [f.report], check: pages(3) },
    'compress-pdf': { files: [f.scan], check: pages(1) },
    'repair-pdf': { files: [f.report], check: pages(3) },
    'ocr-pdf': { files: [f.scan], check: says('Permits cost 40 dollars') },
    'protect-pdf': { files: [f.report], before: [type('input[type=password], input[autocomplete=new-password]', 'hunter22'), async (page) => { const all = await page.$$('input[type=password], input[autocomplete=new-password]'); if (all[1]) await all[1].type('hunter22'); }], check: says('eight', 'hunter22') },
    'unlock-pdf': { files: [f.locked], before: [type('input[type=password]', 'secret')], check: says('eight') },
    'redact-pdf': { files: [f.report], check: async ([file]) => expect(!(await textOf(file)).includes('Whitfield'), 'the name is still there'), before: [type('#main textarea', 'Whitfield')] },
    'pdf-to-jpg': { files: [f.report], check: async (files) => expect(files.length > 0 && files[0].bytes.length > 3000, 'too small') },
    'pdf-to-word': { files: [f.report], check: async ([file]) => expect((await partOf(file, 'word/document.xml')).includes('opens at eight'), 'text is missing') },
    'pdf-to-powerpoint': { files: [f.report], check: async ([file]) => expect((await partOf(file, 'ppt/slides/slide1.xml')).includes('Harbour'), 'text is missing') },
    'pdf-to-excel': { files: [f.report], check: async ([file]) => expect((await JSZip.loadAsync(file.bytes)).file('xl/workbook.xml'), 'is not a workbook') },
    'pdf-to-markdown': { files: [f.report], check: async ([file]) => expect(file.bytes.toString().includes('# Chapter 1'), file.bytes.toString().slice(0, 200)) },
    'pdf-to-pdfa': { files: [f.report], check: async ([file]) => expect(file.bytes.toString('latin1').includes('pdfaid'), 'has no PDF/A mark') },
    'image-to-pdf': { files: [f.photo, f.picture], check: pages(2) },
    'word-to-pdf': { files: [f.letter], check: says('Harbour rules') },
    'powerpoint-to-pdf': { files: [f.deck], check: says('Harbour rules') },
    'excel-to-pdf': { files: [f.sheet], check: says('Pilot') },
    'scan-to-pdf': { files: [f.photo], check: pages(1) },
    'edit-pdf': { files: [f.report], before: [(page) => press(page, 'Add text'), drag([0.2, 0.4], [0.6, 0.45]), (page) => page.keyboard.type('Added by hand')], check: says('Added by hand') },
    'sign-pdf': {
        files: [f.report],
        before: [async (page) => {
            await press(page, 'Type');
            const input = await page.waitForSelector('aria/Your name');
            await input.type('Dana Whitfield');
            await press(page, 'Place on the page');
        }],
        check: pages(3),
    },
    'pdf-forms': { files: [f.form], before: [type('#main input:not([type=file], [type=radio], [type=checkbox], [type=range], [type=color])', 'Dana Whitfield')], check: async ([file]) => expect((await PDFDocument.load(file.bytes)).getForm().getTextField('Name').getText() === 'Dana Whitfield', 'the field is empty') },
    'watermark-pdf': { files: [f.report], check: pages(3) },
    'compare-pdf': { files: [f.report, f.report2], check: async (files, page) => { expect(await pagesOf(files[0]) === 3, 'wrong pages'); expect((await page.$eval('#main', (node) => node.textContent)).includes('differences'), 'no list of differences'); } },
};

/** Stand-ins for the AI models of Chrome, which a headless browser does not have. */
const fakeModels = () => {
    const create = (made) => async (options) => { options.monitor?.({ addEventListener: (_type, listener) => listener({ loaded: 1 }) }); return made; };
    globalThis.Translator = { availability: async () => 'downloadable', create: create({ translate: async (text) => text.replace(/\p{L}+/gu, 'wort') }) };
    globalThis.Summarizer = { availability: async () => 'available', create: async (options) => create({ summarize: async () => (options.type === 'tldr' ? 'Rules of the harbour.' : '* The office opens at eight.\n* Permits cost money.') })(options) };
};
CASES['translate-pdf'] = { files: [f.report], models: true, before: [async (page) => { await page.waitForSelector('#main select'); await page.waitForFunction(() => document.querySelector('#main select').value === 'en'); await page.select('#main div:nth-child(2) > select', 'de'); }], check: says('wort wort') };
CASES['summarize-pdf'] = { files: [f.report], models: true, check: async ([file], page) => { expect(file.bytes.toString().includes('- The office opens at eight. (page'), file.bytes.toString()); expect((await page.$eval('#main', (node) => node.textContent)).includes('Rules of the harbour.'), 'no summary on the page'); } };

const browser = await launch();
let failed = 0;
if (only.length === 0 || only.includes('html-to-pdf')) {
    const page = await open(browser, 'html-to-pdf');
    try {
        await type('#main input[inputmode=url]', 'http://localhost:3000')(page);
        await press(page, 'Save as PDF');
        const refused = await result(page);
        expect(!refused.ok, 'opened a private address');
        page.problems.length = 0;
        await press(page, 'HTML file');
        await addFiles(page, [f.web]);
        await page.waitForFunction(() => document.querySelector('#main iframe')?.contentDocument?.body?.textContent.includes('The harbour office opens at eight.'));
        await page.evaluate(() => { document.querySelector('#main iframe').contentWindow.print = () => { globalThis.printed = document.title; }; });
        await press(page, 'Save as PDF');
        expect(await page.evaluate(() => globalThis.printed), 'did not print');
        expect(page.problems.length === 0, page.problems.join('; '));
        console.log('ok    html-to-pdf');
    } catch (error) { failed += 1; console.log(`FAIL  html-to-pdf: ${error.message}`); }
    await page.close();
}
for (const [slug, { files, models, before = [], check }] of Object.entries(CASES)) {
    if (only.length > 0 && !only.includes(slug)) continue;
    const started = Date.now();
    const page = await open(browser, slug, { start: models && fakeModels });
    try {
        await addFiles(page, files);
        await page.waitForSelector('#run-hint', { timeout: 60_000 });
        for (const step of before) await step(page);
        await page.waitForFunction(() => { const go = document.querySelector('[aria-describedby=run-hint]'); return go && !go.disabled; }, { timeout: 60_000 })
            .catch(async () => { throw new Error(`cannot start: ${await page.$eval('#run-hint', (node) => node.textContent)}`); });
        // The panel can still move while pictures load, so the click is sent to the button itself.
        await page.$eval('[aria-describedby=run-hint]', (go) => go.click());
        const outcome = await result(page, 120_000);
        expect(outcome.ok, outcome.title);
        await check(outcome.files, page);
        expect(page.problems.length === 0, page.problems.join('; '));
        console.log(`ok    ${slug}  ${((Date.now() - started) / 1000).toFixed(1)} s  ${outcome.files.map(({ name, bytes }) => `${name} ${bytes.length}`).join(', ')}`);
    } catch (error) {
        failed += 1;
        console.log(`FAIL  ${slug}: ${error.message}${page.problems.length ? `\n      ${page.problems.join('\n      ')}` : ''}`);
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/fail-${slug}.png` });
    }
    await page.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
