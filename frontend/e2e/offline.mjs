// Installs the offline copy, switches the server off for real, and uses the tools: node e2e/offline.mjs (after `npm run build`)
import { spawn } from 'node:child_process';

process.env.BASE_URL = 'http://localhost:3112';
const { BASE, addFiles, launch, open, press, result } = await import('./browser.mjs');
const { makeFixtures } = await import('./fixtures.mjs');

const expect = (value, message) => { if (!value) throw new Error(message); };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const answers = () => fetch(BASE).then(({ ok }) => ok, () => false);
const f = await makeFixtures();
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', '3112'], { stdio: 'ignore' });
const browser = await launch();

const shareFile = () => {
    const form = Object.assign(document.createElement('form'), { method: 'post', action: '/open', enctype: 'multipart/form-data' });
    const input = Object.assign(document.createElement('input'), { type: 'file', name: 'files' });
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'shared photo.png', { type: 'image/png' }));
    input.files = files.files;
    form.append(input);
    document.body.append(form);
    form.submit();
};

const typePasswords = async (page) => {
    for (const field of await page.$$('#main input[type=password]')) await field.type('hunter22');
};

const use = async ({ slug, files, before }, when) => {
    const page = await open(browser, slug);
    await addFiles(page, files);
    await page.waitForSelector('#run-hint', { timeout: 60_000 });
    await before?.(page);
    await page.waitForFunction(() => !document.querySelector('[aria-describedby=run-hint]').disabled, { timeout: 60_000 });
    await page.$eval('[aria-describedby=run-hint]', (go) => go.click());
    const outcome = await result(page, 120_000);
    expect(outcome.ok, `${slug}: ${outcome.title}`);
    console.log(`ok      ${slug} ${when}`);
    await page.close();
};

const office = { slug: 'word-to-pdf', files: [f.letter] };
const TOOLS = [
    office,
    { slug: 'merge-pdf', files: [f.report, f.report2] },
    { slug: 'compress-pdf', files: [f.report] },
    { slug: 'protect-pdf', files: [f.report], before: typePasswords },
    { slug: 'pdf-to-word', files: [f.report] },
    { slug: 'pdf-to-pdfa', files: [f.report] },
];

try {
    for (let tries = 0; !(await answers()); tries += 1) {
        expect(tries < 60, 'the server did not start');
        await pause(500);
    }
    let page = await open(browser, '');
    await press(page, 'Save for offline use');
    await page.waitForFunction(() => /Saved on this device|Not everything/.test(document.querySelector('#main').textContent), { timeout: 180_000 });
    expect(await page.evaluate(() => document.querySelector('#main').textContent.includes('Saved on this device')), 'saving failed');
    console.log('ok      saved for offline use');

    // What the share menu of a phone does.
    await page.evaluate(shareFile);
    await page.waitForFunction(() => document.querySelector('#main')?.textContent.includes('shared photo.png'), { timeout: 30_000 });
    console.log('ok      a shared file arrives on the home page');
    await page.close();
    await use(office, 'the first time, which keeps the converter');

    server.kill();
    for (let tries = 0; await answers(); tries += 1) {
        expect(tries < 40, 'the server is still there');
        await pause(250);
    }

    for (const tool of TOOLS) await use(tool, 'without a server');
    page = await open(browser, 'no-such-page');
    expect(await page.evaluate(() => document.querySelector('h1').textContent === 'You are offline'), 'an unknown page should say that there is no network');
    console.log('ok      message for pages that are not saved');
} catch (error) {
    console.log(`FAILED  ${error.message}`);
    process.exitCode = 1;
} finally {
    server.kill();
    await browser.close();
}
