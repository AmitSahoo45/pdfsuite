# PDFSuite

31 PDF tools that run in the visitor's own browser: merge, split, compress, OCR, convert to and from Office, redact, sign, compare and more. Files are not uploaded.

## Start

Needs Node.js 22 or later.

```bash
cd frontend
npm install
npm run dev
```

The first start copies the PDF, OCR and LibreOffice engines from `node_modules` to `public/vendor` (about 140 MB), so the site loads no code from other hosts.

## What needs a server

| Feature | What is sent |
|---|---|
| HTML to PDF with a web address | The address. A headless Chrome in a server function opens it. |
| Summarize and Translate, only if the visitor picks the cloud | The text of the document, through Vercel AI Gateway |
| Everything else | Nothing |

## Settings

All are optional.

| Variable | Effect |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | Address for canonical links, sitemap and share cards. On Vercel the production address is used when this is missing. |
| `AI_GATEWAY_API_KEY` | Turns on cloud AI for Summarize and Translate |
| `AI_CLOUD=on` | The same on Vercel, without a key: the deployment signs in by itself |
| `AI_GATEWAY_MODEL` | Another model than `anthropic/claude-opus-5.6` |
| `CHROME_PATH` | Chrome for HTML to PDF and the browser tests, if it is not in the usual place |

Cloud AI is off until you turn it on, because each request costs money. Before you do, set a budget in AI Gateway and a rate limit in the Vercel Firewall: the limit in the code only counts within one server instance.

## Test

```bash
npm run lint
npm run typecheck
npm test                      # units and operations, in Node

npm run build && npx next start -p 3111
node e2e/tools.mjs            # every tool, in Chrome, with real files
node e2e/site.mjs             # home page and workflows
node e2e/offline.mjs          # offline copy; starts and stops its own server
node e2e/a11y.mjs             # accessibility of every page
node e2e/web.mjs              # saves real web pages; needs the internet
node e2e/weak-network.mjs     # the converter download on a connection that freezes or breaks
```

## Deploy

On Vercel, set the root directory to `frontend` and the Node.js version to 22 or later. No other setup is needed.

After changing the logo, a tool's name or its drawing, run `node scripts/brand.mjs` against a running site to redraw the icons and share cards.
