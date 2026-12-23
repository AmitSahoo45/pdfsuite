// Takes a picture of a page: node e2e/look.mjs <path> <out.png> [--dark] [--mobile] [--full] [--file a.pdf]... [--press "Text"]... [--wait ms]
import { addFiles, launch, open, press } from './browser.mjs';

const [path, out, ...rest] = process.argv.slice(2);
const all = (flag) => rest.flatMap((value, index) => (value === flag ? [rest[index + 1]] : []));
const browser = await launch();
const page = await open(browser, path, { dark: rest.includes('--dark'), ...(rest.includes('--mobile') ? { width: 390, height: 844 } : {}) });
const files = all('--file');
if (files.length > 0) await addFiles(page, files);
await new Promise((done) => setTimeout(done, files.length > 0 ? 3500 : 500));
for (const text of all('--press')) { await press(page, text); await new Promise((done) => setTimeout(done, 1200)); }
await new Promise((done) => setTimeout(done, Number(all('--wait')[0] ?? 0)));
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
if (overflow > 0) console.log('scrolls sideways by', overflow);
await page.screenshot({ path: out, fullPage: rest.includes('--full') });
console.log(page.problems.join('\n') || 'no problems');
await browser.close();
