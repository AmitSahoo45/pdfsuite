# PDFSuite

One Next.js 15 app (App Router, React 19, Tailwind 4, TypeScript) in `frontend/`. Work there. The commands, settings and deployment are in `frontend/README.md`.

## Rules that are easy to break

- **Files stay on the device.** No operation may send a file, its text or its name anywhere. The exceptions are listed on `/privacy`; `runsOn` in the tool definition, that page and the FAQs must stay true.
- **Claude costs the owner money.** Ask it only through `askClaude` (`lib/server/ai.ts`), which holds back the highest price of a request before it starts (`lib/server/allowance.ts`). The prices there belong to the model there. The key must not get the name `ANTHROPIC_API_KEY`: old deployments run without any limit when they find it.
- No AGPL or GPL dependencies. New engines go on `/licenses`.
- No code from other hosts: `scripts/vendor.mjs` copies the engines to `public/vendor/<name>-<hash>` and writes their addresses to `constants/engines.json` (both generated, not in git). Take addresses from that file. The production CSP in `next.config.ts` allows only this origin.
- `/vendor/` and `/fonts/` are cached for a year. A changed file in `public/fonts` needs a new name.
- LibreOffice needs `SharedArrayBuffer`, so the COOP and COEP headers must stay.
- Load user PDFs with `loadUnprotectedPdf` (`lib/pdfEncryption.ts`), never with `ignoreEncryption: true`.
- Read a file that somebody chose with `readBytes` in an operation, elsewhere with `readChosen` (`lib/chosenFile.ts`). It says in plain words that the file was changed or deleted since.
- Save PDFs with `savePdf` (`lib/savePdf.ts`): pdf-lib's own `save()` rests so often that long files take ten times as long.
- Copy some pages of a PDF with `openPages` (`lib/pageCopies.ts`). `copyPages` follows every link and brings along pages that were left out.
- Import fontkit only from `lib/fontkit.ts`; it loads a polyfill first that Hindi text needs.
- `pdfjs-dist` is pinned, and `scripts/vendor.mjs` changes its worker. After changing either, run all of `e2e/tools.mjs`, `e2e/old-browser.mjs` and `e2e/site.mjs`. pdf.js uses new browser functions early; `lib/addMissing.mjs` gives them to older browsers.
- Draw PDF pages without the graphics card: `get2d` (`lib/canvas.ts`), or `{ willReadFrequently: true }` in a page component. On the card, one page of a scan takes up to 140 MB, and a few scans can crash the browser.
- Never import `pdf-lib`, pdf.js or an operation statically from a page component. Use `await import(...)`, or the first load grows by hundreds of kB.
- Never commit `.env*`.

## Where things are

| Path | Role |
|---|---|
| `constants/tools/*` | One definition per tool: name, address, texts, limits, FAQs. Pages, menu, search, sitemap and workflows read these. |
| `service/operations/*` | One pure function per tool: files and options in, files out. Runs in the browser worker and in Node tests. |
| `service/operations/options.ts` | Options and defaults of every operation, free of engine imports |
| `worker/operation.worker.ts`, `lib/runOperation.ts` | Runs an operation in its own worker; cancelling ends the worker |
| `components/tool/ToolWorkspace.tsx` | Shared screen: add files, options, run, result |
| `components/tool/tools/*` | What differs per tool. Simple ones are all in `simple.tsx`. |
| `lib/workflow.ts`, `components/workflow/*` | Chains of tools. Passwords and pictures are never saved. |
| `app/api/html-to-pdf` | Headless Chrome behind `lib/server/guardedProxy.ts`, which blocks private addresses. The server has no fonts but those in `lib/server/fonts.ts`: letters that they lack are missing in the PDF. Its Chrome has no WebAssembly either (`--jitless`), so a page built on that stays blank. |
| `app/api/ai/*` | Claude in the cloud, off without a key and a store. `lib/realBrowser.ts` sends the proof that a person asks, `requirePerson` checks it. |
| `lib/warmUp.ts` | Loads what a tool needs while its page is idle, so the first file does not wait. Does nothing when the visitor saves data. |
| `lib/reader.ts` | The `import()` of every part that a screen loads late. Add new ones here: a second `import()` of the same module gets another file name, and the warm-up would fetch the wrong one. |
| `public/sw.js`, `lib/offline.ts` | Offline copy, and the cache for code and engines. Only active in production builds. Every answer carries its build in `X-Build` (`next.config.ts`), and a saved page is only shown together with the code of its build. |
| `lib/announce.ts`, `lib/focusWhenLost.ts`, `lib/focusSoon.ts` | `announce()` tells screen readers what an action did, through one region in the layout. `focusWhenLost()` moves the focus when a pressed button went away with its screen. `focusSoon()` moves it to something the current event adds to the page. |
| `app/globals.css` | Colours and type. `data-stock` picks the paper colour of a tool group. |

## Add a tool

1. Add the id to `types/tool.ts`, a file in `constants/tools/`, and its place in `TOOL_GROUPS`.
2. Write the operation, its options, and a test in `tests/operations/`.
3. Add its screen, and a drawing in `components/glyphs/ToolGlyph.tsx`.
4. Add a case to `e2e/tools.mjs`, then run `node scripts/brand.mjs` for the share card.

## Known traps

- On Windows, start vitest from a path with a capital drive letter (`D:\`), or it finds no tests.
- npm 10.9 can crash while resolving this tree ("edgesOut"). Update the lockfile with `npx npm@11 install --package-lock-only`, then `npm ci`.
- Dev and build share `.next`. Do not build while the dev server runs.

## Style

4 spaces in TS and TSX. Folders are `hook/` and `service/` (singular). Whatever can be dragged, drawn or placed also works with the keyboard and with single taps. Interface text: sentence case, plain words, no exclamation marks, and errors say what to do next.
