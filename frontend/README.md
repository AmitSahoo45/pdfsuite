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
| `CLAUDE_API_KEY` | Turns on Claude in the cloud for Summarize and Translate, together with the store below. The key comes from the [Claude Console](https://platform.claude.com). |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | The Upstash Redis store that counts what Claude costs. Vercel adds both when the store is connected to the project. |
| `CHROME_PATH` | Chrome for HTML to PDF and the browser tests, if it is not in the usual place |

Cloud AI costs money, so it is off until the key and the store are both there. It uses Claude Haiku 5.5 and spends at most $5 a month, $0.50 a day, and $0.20 a day for each visitor (`lib/server/allowance.ts`). A request only starts when its highest possible price fits into all three, and when Vercel's BotID says that a person sent it. Visitors from places where Anthropic does not allow the use of Claude are refused. To turn it on:

1. In the Claude Console, make a workspace for this site. On [Spend limits](https://platform.claude.com/spending/spend-limits), under "Workspace limits", set its monthly limit to $5. This limit holds even if everything here fails. Turn off auto-reload on the billing page.
2. In the Vercel project, open Storage and create an Upstash for Redis database: free plan, region Washington, D.C. (iad1). Connect it to the project.
3. In the Claude Console, create a key that never expires and whose scope is that workspace. With the scope "Default", the limit of step 1 does not count; with "Organization", no request works.
4. Add the key to the Vercel project as `CLAUDE_API_KEY`, sensitive and for Production only. Not as `ANTHROPIC_API_KEY`: earlier versions of this app have none of these limits, and they start when they find a key under that name.
5. In the Vercel Firewall, add a rate limit for paths that start with `/api/`: 100 requests in 10 minutes for each address. The longest translation needs about 75 at most.
6. Deploy again. The pages learn at build time that the cloud is there. Summarize a document, and check in the Claude Console that its cost shows up under that workspace.

To stop it at once, disable the key in the Claude Console. Upstash deletes a free database after about 30 days without a request and writes an e-mail first; the cloud then refuses to work until there is a new one.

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
node e2e/cloud.mjs            # Claude in the cloud, with stand-ins; its first lines say how to build for it
node e2e/weak-network.mjs     # downloads on a connection that freezes or breaks; add `office` or `code` for one half
```

## Deploy

On Vercel, set the root directory to `frontend` and the Node.js version to 22 or later. No other setup is needed.

After changing the logo, a tool's name or its drawing, run `node scripts/brand.mjs` against a running site to redraw the icons and share cards. The heading font holds only the widths and weights in use; the comment in `app/layout.tsx` says how to cut it again.
