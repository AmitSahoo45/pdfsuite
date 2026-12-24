# PDFSuite

31 PDF tools that run in the visitor's own browser: merge, split, compress, OCR, convert to and from Office, redact, sign, compare and more. Files are not uploaded.

## Start

Needs Node.js 22 or later.

```bash
cd frontend
npm install
npm run dev
```

The first start copies the PDF, OCR and LibreOffice engines from `node_modules` to `public/vendor` (about 140 MB), so the site loads no code from other hosts. Each folder name carries a hash of the version and of the way it is copied, so browsers can keep the engines for a year.

## What needs a server

| Feature | What is sent |
|---|---|
| HTML to PDF with a web address | The address. A headless Chrome in a server function opens it. |
| Summarize and Translate, only when the visitor presses “Send the text” | The text of the document, to Anthropic. The AI of the browser needs no server. |
| Everything else | Nothing |

## Settings

All are optional.

| Variable | Effect |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | Address for canonical links, sitemap and share cards. On Vercel the production address is used when this is missing. |
| `ANTHROPIC_API_KEY` | Turns on Claude in the cloud for Summarize and Translate. The key comes from the [Claude Console](https://platform.claude.com). |
| `AI_MODEL` | Another model than `claude-opus-5-6`. `claude-haiku-5-5` costs much less. |
| `CHROME_PATH` | Chrome for HTML to PDF and the browser tests, if it is not in the usual place |

Cloud AI is off without a key, because each request costs money. To turn it on:

1. In the Claude Console, make a workspace for this site and set its spending limit. This is the hard limit.
2. In the Vercel Firewall, add a rate limit for paths that start with `/api/`: 100 requests in 10 minutes for each address. The longest translation needs about 75 at most. The limit in the code only counts within one server instance.
3. Make a key in that workspace and add it to the project as `ANTHROPIC_API_KEY`.
4. Deploy again. The pages learn at build time that the cloud is there.

## Test

```bash
npm run lint
npm run typecheck
npm test                      # units and operations, in Node

npm run build && npx next start -p 3111
node e2e/tools.mjs            # every tool, in Chrome, with real files
node e2e/site.mjs             # home page and workflows
node e2e/old-browser.mjs      # every tool in a browser of 2023; starts and stops its own server
node e2e/offline.mjs          # offline copy; starts and stops its own server
node e2e/a11y.mjs             # accessibility of every page
node e2e/web.mjs              # saves real web pages; needs the internet
node e2e/cloud.mjs            # Claude in the cloud, with a stand-in; build with ANTHROPIC_API_KEY=test first
node e2e/weak-network.mjs     # downloads on a connection that freezes or breaks; add `office` or `code` for one half
```

## Deploy

On Vercel, set the root directory to `frontend` and the Node.js version to 22 or later. No other setup is needed.

After changing the logo, a tool's name or its drawing, run `node scripts/brand.mjs` against a running site to redraw the icons and share cards. The heading font holds only the widths and weights in use; the comment in `app/layout.tsx` says how to cut it again.
