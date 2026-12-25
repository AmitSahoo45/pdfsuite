// Summarize and Translate in the cloud. Stand-ins take the place of Claude, the store that counts and the check for
// robots. Build with the settings of the cloud first, any text will do:
// CLAUDE_API_KEY=test KV_REST_API_URL=test KV_REST_API_TOKEN=test npm run build && node e2e/cloud.mjs [part of a name]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

import { runScript } from '../tests/redis.ts';

process.env.BASE_URL = 'http://localhost:3113';
const { BASE, addFiles, launch, open, press, result } = await import('./browser.mjs');
const { makeFixtures } = await import('./fixtures.mjs');

const expect = (value, message) => { if (!value) throw new Error(message); };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (check, message) => { for (let tries = 0; !(await check()); tries += 1) { expect(tries < 60, message); await pause(500); } };
const f = await makeFixtures();

/** What reached Claude, and whether we gave up waiting for the answer. */
const asked = [];
/** What the store counted, in billionths of a dollar: for the month, the day, and the day of the visitor. */
const counters = new Map();
const spent = () => [...counters.values()].join();
/** Price of 3000 tokens in and 400 out. */
const PRICE = 3000 * 100 + 400 * 500;
/** Claude answers when this is over. */
let writing = Promise.resolve();
let robot = false;
let broken = false;

/** What the store does for one command. */
const count = (command, ...values) => {
    if (command === 'MGET') return values.map((name) => counters.has(name) && String(counters.get(name)));
    const [name, amount] = values;
    if (command === 'INCRBY') counters.set(name, (counters.get(name) ?? 0) + Number(amount));
    return command === 'INCRBY' ? counters.get(name) : 1;
};
const ANSWERS = {
    '/v1/is-bot': ({ headers }) => ({ isBot: robot || new Headers(headers).get('x-is-human') !== '{"b":0,"v":"1","e":"proof","d":0}' }),
    '/pipeline': (commands) => (broken ? { error: 'ERR max requests limit exceeded' } : commands.map(([command, ...values]) => ({
        result: command === 'EVAL' ? runScript(count, values) : count(command, ...values),
    }))),
    '/v1/messages/count_tokens': () => ({ input_tokens: 3000 }),
};
const others = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const { pathname } = new URL(request.url, 'http://localhost');
    const answerTo = ANSWERS[pathname];
    if (answerTo) { response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answerTo(JSON.parse(body)))); return; }
    if (pathname !== '/v1/messages') { response.writeHead(404).end(); console.log(`FAILED  nobody should ask for ${pathname}`); process.exitCode = 1; return; }
    const { system, messages: [{ content }] } = JSON.parse(body);
    const entry = { body, givenUp: false };
    asked.push(entry);
    response.on('close', () => { entry.givenUp = !response.writableFinished; });
    await writing;
    const answer = system.startsWith('You translate')
        ? { segments: JSON.parse(content).map(({ id, text }) => ({ id, text: text.replace(/\p{L}+/gu, 'wort') })) }
        : { overview: 'Rules of the harbour.', points: [{ text: 'The office opens at eight.', pages: [1, 2] }] };
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const event of [
        { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: 'claude', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3000, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: JSON.stringify(answer) } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 400 } },
        { type: 'message_stop' },
    ]) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    response.end();
});
await new Promise((done) => others.listen(3114, '127.0.0.1', done));
const OTHERS = 'http://127.0.0.1:3114';
const server = spawn(process.execPath, ['--import', new URL('./vercel.mjs', import.meta.url).href, 'node_modules/next/dist/bin/next', 'start', '-p', '3113'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, CLAUDE_API_KEY: 'test', ANTHROPIC_BASE_URL: OTHERS, KV_REST_API_URL: OTHERS, KV_REST_API_TOKEN: 'test', OVERRIDE_BOTID_SERVER_URL: OTHERS, VERCEL_OIDC_TOKEN: 'test' },
});
const browser = await launch();

const CLOUD = '#main input[type=radio][value=cloud]';
const DEVICE = '#main input[type=radio][value=device]';
const isChosen = (page, selector) => page.$eval(selector, (radio) => radio.checked);
const say = (page) => page.$eval('#main', (node) => node.textContent);
const canRun = (page) => page.waitForFunction(() => !document.querySelector('[aria-describedby=run-hint]').disabled, { timeout: 20_000 });
const start = async (slug, options) => {
    const page = await open(browser, slug, options);
    await addFiles(page, [f.report]);
    await page.waitForSelector(CLOUD, { timeout: 20_000 }).catch(() => { throw new Error('the cloud is not offered: build with its settings, see the first lines of this file'); });
    return page;
};
const run = async (page) => {
    await canRun(page);
    await page.$eval('[aria-describedby=run-hint]', (go) => go.click());
    const outcome = await result(page, 30_000);
    expect(outcome.ok, outcome.title);
    return outcome.files[0];
};
/** Runs a summary that the server has to refuse, before it costs anything. */
const refuse = async (status, message) => {
    const page = await start('summarize-pdf', { start: plainBrowser });
    const before = spent();
    await canRun(page);
    await page.$eval('[aria-describedby=run-hint]', (go) => go.click());
    const outcome = await result(page, 30_000);
    expect(!outcome.ok && outcome.title.includes(message), outcome.title);
    expect(asked.length === 0, 'Claude was asked');
    expect(spent() === before, `it was counted: ${before} before, ${spent()} after`);
    page.problems = page.problems.filter((problem) => !problem.includes(`status of ${status}`));
    return page;
};

/** Newer versions of Chrome bring models of their own. */
const plainBrowser = () => { delete globalThis.Summarizer; delete globalThis.Translator; };
const slowBrowser = () => { globalThis.Summarizer = { availability: () => new Promise(() => { }) }; };
const ableBrowser = () => { globalThis.Summarizer = { availability: async () => 'available', create: async () => { throw new Error('this should run in the cloud'); } }; };

const spanishBrowser = () => { globalThis.Translator = { availability: async ({ targetLanguage }) => (targetLanguage === 'es' ? 'available' : 'unavailable'), create: async () => { throw new Error('this should run in the cloud'); } }; };

const CASES = {
    'summarizes in the cloud when the browser has no AI': async () => {
        const page = await start('summarize-pdf', { start: plainBrowser });
        await canRun(page);
        expect(await isChosen(page, CLOUD), 'the cloud is not chosen');
        expect(await page.$eval(DEVICE, (radio) => radio.disabled), 'the device can be chosen');
        expect(asked.length === 0, 'something was sent before the button was pressed');
        const file = await run(page);
        expect(file.bytes.toString().includes('- The office opens at eight. (pages 1, 2)'), file.bytes.toString());
        expect((await say(page)).includes('Rules of the harbour.'), 'no summary on the page');
        expect(asked.length === 1 && asked[0].body.includes('Permits cost 40 dollars'), 'the text did not arrive');
        expect(!asked[0].body.includes('report'), 'the file name was sent');
        expect(spent() === [PRICE, PRICE, PRICE].join(), `counted ${spent()}`);
        return page;
    },
    'translates in the cloud when the browser has no AI': async () => {
        const page = await start('translate-pdf', { start: plainBrowser });
        await page.waitForFunction(() => document.querySelector('#main select').value === 'en');
        await page.select('#main div:nth-child(2) > select', 'de');
        await run(page);
        expect((await say(page)).includes('in the cloud'), 'does not say where it ran');
        return page;
    },
    'lets people choose the cloud while the browser is still checking': async () => {
        const page = await start('summarize-pdf', { start: slowBrowser });
        expect(!(await isChosen(page, CLOUD)), 'the cloud was chosen without asking');
        await page.click(CLOUD);
        await run(page);
        return page;
    },
    'prefers the device, and keeps the choice of the visitor': async () => {
        const page = await start('summarize-pdf', { start: ableBrowser });
        await page.waitForFunction((selector) => document.querySelector(selector).checked, { timeout: 30_000 }, DEVICE);
        await page.click(CLOUD);
        await page.select('#main select', 'es');
        await pause(1000);
        expect(await isChosen(page, CLOUD), 'the choice was lost');
        await run(page);
        return page;
    },
    'never goes from the device to the cloud by itself': async () => {
        const page = await start('translate-pdf', { start: spanishBrowser });
        await page.waitForFunction(() => document.querySelector('#main select').value === 'en');
        const to = '#main div:nth-child(2) > select';
        await page.select(to, 'es');
        await page.waitForFunction((selector) => document.querySelector(selector).checked, { timeout: 20_000 }, DEVICE);
        await page.select(to, 'de');
        await page.waitForFunction((selector) => document.querySelector(selector).disabled, { timeout: 20_000 }, DEVICE);
        await pause(500);
        expect(!(await isChosen(page, CLOUD)), 'the cloud was chosen without asking');
        expect(await page.$eval('[aria-describedby=run-hint]', (go) => go.disabled), 'it can run without a choice');
        expect(asked.length === 0, 'something was sent');
        await page.click(CLOUD);
        await run(page);
        return page;
    },
    // Claude bills the whole answer either way, and only a finished one says what it cost.
    'counts what an answer really cost when the visitor cancels': async () => {
        let finish;
        writing = new Promise((done) => { finish = done; });
        const page = await start('summarize-pdf', { start: plainBrowser });
        await canRun(page);
        await page.$eval('[aria-describedby=run-hint]', (go) => go.click());
        await until(() => asked.length === 1, 'nothing was asked');
        const highest = [...counters.values()];
        expect(highest.length === 3 && highest.every((amount) => amount > PRICE), `held back ${highest}`);
        await press(page, 'Cancel');
        await pause(2000);
        expect(!asked[0].givenUp, 'the request was given up');
        finish();
        await until(() => spent() === [PRICE, PRICE, PRICE].join(), 'the real cost was not counted');
        return page;
    },
    'refuses robots': async () => {
        robot = true;
        const page = await refuse(403, 'did not pass the check for robots');
        robot = false;
        return page;
    },
    'refuses everybody while nothing counts': async () => {
        broken = true;
        const page = await refuse(503, 'does not work right now');
        broken = false;
        return page;
    },
    // Last, because the server remembers for a minute that the limit is reached.
    'refuses a visitor who used up the share of the day': async () => {
        await run(await start('summarize-pdf', { start: plainBrowser }));
        asked.length = 0;
        const visitor = [...counters.keys()].find((name) => /^cloud:\d{4}-\d\d-\d\d:/.test(name));
        counters.set(visitor, 200_000_000 - 1);
        return refuse(429, 'Your internet connection has reached its daily limit');
    },
};

try {
    await until(() => fetch(BASE).then(({ ok }) => ok, () => false), 'the server did not start');
    for (const [name, test] of Object.entries(CASES).filter(([title]) => title.includes(process.argv[2] ?? ''))) {
        asked.length = 0;
        counters.clear();
        try {
            const page = await test();
            expect(page.problems.length === 0, page.problems.join('; '));
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name.replace(/\W+/g, '-')}.png` });
            await page.close();
            console.log(`ok      ${name}`);
        } catch (error) {
            console.log(`FAILED  ${name}: ${error.message}`);
            process.exitCode = 1;
        }
    }
} finally {
    server.kill();
    others.close();
    others.closeAllConnections();
    await browser.close();
}
