// Saves real web pages through the server function, which needs the internet: node e2e/web.mjs (the app must be running at BASE_URL)
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { launch, open, press, result } from './browser.mjs';

const CASES = [
    { url: 'example.com', says: 'documentation examples' },
    { url: 'https://en.wikipedia.org/wiki/PDF', says: 'Portable Document Format' },
    { url: 'http://169.254.169.254/latest/meta-data/', refused: true },
    { url: 'http://localhost:3000', refused: true },
    { url: 'https://no-such-site-here.invalid', refused: true },
];

const browser = await launch();
let failed = 0;
for (const { url, says, refused } of CASES) {
    const started = Date.now();
    const page = await open(browser, 'html-to-pdf');
    try {
        await (await page.waitForSelector('#main input[inputmode=url]')).type(url);
        await press(page, 'Save as PDF');
        const { ok, title, files } = await result(page, 100_000);
        if (ok === Boolean(refused)) throw new Error(title);
        let note = title;
        if (ok) {
            const doc = await getDocument({ data: new Uint8Array(files[0].bytes), verbosity: 0 }).promise;
            const text = (await (await doc.getPage(1)).getTextContent()).items.map((item) => item.str).join(' ');
            if (!text.includes(says)) throw new Error(`does not say "${says}": ${text.slice(0, 200)}`);
            note = `${files[0].name} ${files[0].bytes.length} bytes, ${doc.numPages} pages`;
        }
        console.log(`ok    ${url}  ${((Date.now() - started) / 1000).toFixed(1)} s  ${note}`);
    } catch (error) { failed += 1; console.log(`FAIL  ${url}: ${error.message}`); }
    await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
