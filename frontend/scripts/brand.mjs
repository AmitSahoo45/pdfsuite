/**
 * Draws the app icons and the pictures for shared links, with the fonts and drawings of the site itself.
 * Needs Chrome and a running site: BASE_URL=http://localhost:3111 node scripts/brand.mjs
 */
import { mkdir, writeFile } from 'node:fs/promises';

import { BASE, launch } from '../e2e/browser.mjs';

const browser = await launch();
const page = await browser.newPage();
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 180_000 });

const logo = await page.evaluate(() => {
    const svg = document.querySelector('svg[viewBox="0 0 32 32"]').cloneNode(true);
    svg.removeAttribute('class');
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return svg.outerHTML.replaceAll('var(--logo-tile, #001489)', '#001489');
});
const tools = await page.evaluate(() => [...document.querySelectorAll('[data-stock] ul a.glyph-host')].filter((link) => link.querySelector('h3')).map((link) => {
    const band = link.closest('[data-stock]');
    return { slug: link.getAttribute('href').slice(1), name: link.querySelector('h3').textContent, short: link.querySelector('h3 + span').textContent, stock: band.dataset.stock, glyph: link.querySelector('svg').outerHTML };
}));

await mkdir('public/icons', { recursive: true });
await mkdir('public/og', { recursive: true });
await writeFile('app/icon.svg', logo);

const icons = await browser.newPage();
const drawIcon = async (size, { full = false } = {}) => {
    await icons.setViewport({ width: size, height: size });
    // Round masks cut the corners off, so there the drawing gets some room.
    const scale = full ? 0.86 : 1;
    await icons.setContent(`<style>*{margin:0}body{width:${size}px;height:${size}px;display:grid;place-items:center;${full ? 'background:#001489' : ''}}svg{width:${size * scale}px;height:${size * scale}px;display:block}</style>${logo}`);
    return icons.screenshot({ omitBackground: !full });
};
await writeFile('public/icons/icon-192.png', await drawIcon(192));
await writeFile('public/icons/icon-512.png', await drawIcon(512));
await writeFile('public/icons/maskable-512.png', await drawIcon(512, { full: true }));
await writeFile('app/apple-icon.png', await drawIcon(180, { full: true }));

/** An .ico file may hold PNG pictures: a directory with one entry each, then the pictures. */
const pictures = await [16, 32, 48].reduce(async (list, size) => [...await list, { size, png: Buffer.from(await drawIcon(size)) }], Promise.resolve([]));
const head = Buffer.alloc(6 + (16 * pictures.length));
head.writeUInt16LE(1, 2);
head.writeUInt16LE(pictures.length, 4);
let offset = head.length;
pictures.forEach(({ size, png }, index) => {
    const at = 6 + (16 * index);
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
});
await writeFile('app/favicon.ico', Buffer.concat([head, ...pictures.map(({ png }) => png)]));

// Without scripts the page keeps its styles and fonts, and nothing on it moves while we draw over it.
await page.setJavaScriptEnabled(false);
await page.setViewport({ width: 1200, height: 630 });
await page.goto(`${BASE}/offline`, { waitUntil: 'load' });
await page.bringToFront();
const card = async (file, { title, text, stock, picture }) => {
    await page.evaluate((html) => { document.body.innerHTML = html; }, `
        <div ${stock ? `data-stock="${stock}"` : ''} class="glyph-host" style="position:fixed;inset:0;display:grid;grid-template-columns:${picture ? '1fr 400px' : '1fr'};align-items:center;gap:40px;padding:0 72px 60px;background:${stock ? 'var(--band)' : '#001489'};color:${stock ? '#001489' : '#fff'}">
            <div>
                <div class="type-display" style="font-size:${picture ? 104 : 108}px;line-height:.92">${title}</div>
                <div style="margin-top:26px;font-size:34px;line-height:1.3">${text}</div>
                <div style="position:absolute;left:72px;bottom:52px;display:flex;align-items:center;gap:16px;font-size:30px;font-weight:600"><span style="width:52px">${logo}</span>PDFSuite</div>
            </div>
            ${picture ? `<div class="og-picture">${picture}</div>` : ''}
        </div>
        <style>.og-picture svg{width:400px!important;height:auto!important;aspect-ratio:auto}</style>`);
    await writeFile(`public/og/${file}.png`, await page.screenshot());
};
for (const tool of tools) await card(tool.slug, { title: tool.name, text: tool.short, stock: tool.stock, picture: tool.glyph });
await card('home', { title: 'Every PDF tool.<br>Your files stay put.', text: 'Merge, shrink, convert, edit and sign PDFs right in your browser.' });
console.log(`${tools.length + 1} cards`);
await browser.close();
