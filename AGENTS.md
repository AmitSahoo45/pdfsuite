# PDFSuite

Git root wraps a single Next.js 15 app in `frontend/`. Do all install, lint, test, and edits there. npm + `package-lock.json`. No CI.

## Commands

```bash
cd frontend
npm install
npm run dev          # webpack; `dev:turbopack` exists separately
npm run lint
npm test             # vitest run
npx vitest run tests/zipService.test.ts
npx tsc --noEmit     # no npm typecheck script
```

On Windows run vitest from an uppercase-drive cwd (`D:\...`); a lowercase `d:` cwd makes every file fail with "No test suite found".

Python 3.12 (`.python-version`) + `requirements.txt` are for the Vercel compress function only. There is no local Python test/dev runner.

## What actually exists

Live tools: `/merge-pdf`, `/split-pdf`, `/edit-pdf`, `/image-to-pdf` (labelled “JPG to PDF”), `/compress-pdf`. Home `FEATURES` lists many more; those are “Coming Soon” cards, not routes.

- Merge/split/preview: **browser-only** (`pdf-lib`, pdf.js worker). No server PDF processing.
- Edit: **browser-only overlay editor** (`/edit-pdf`). pdf.js canvas + SVG overlays, flatten with pdf-lib + `@pdf-lib/fontkit` + Noto Sans under `public/fonts/`. Do not reuse `PdfToolLayout`; use `EditPdfLayout`. 1 file / 25 MB.
  - Import fontkit only from `lib/fontkit.ts`: it loads `regenerator-runtime` first, which fontkit's Indic shaper needs (without it Hindi text throws `regeneratorRuntime is not defined`).
  - `lib/editTextShaping.ts` splits each line into script runs; Devanagari runs are shaped by fontkit and drawn as positioned glyphs (`TJ`), everything else goes through plain `drawText`. Other complex scripts (Arabic, Bengali, Tamil, …) are not shaped.
  - `lib/editAnnotationFlatten.ts` paints annotations and form fields that sit under an edit into the page content (and removes them) so edits draw on top. Annotations without an appearance stream, links, and hidden/OC annotations are left as they are.
- Protected PDFs: pdf-lib cannot decrypt, so Edit/Merge/Split refuse any encrypted PDF. Load user PDFs with `loadUnprotectedPdf` (`lib/pdfEncryption.ts`), not `PDFDocument.load(..., { ignoreEncryption: true })`; pages pass `rejectProtected: true` to `usePdfFiles`.
- JPG to PDF (`/image-to-pdf`): **browser-only** (pdf-lib + canvas; `utif2` via dynamic import for TIFF). JPEG/PNG are embedded as-is (EXIF orientation via the PDF matrix); other formats and TIFF pages are rasterized within a 16.7 MP budget. Page/EXIF math lives in pure `lib/imageToPdfLayout.ts` + `lib/imageRaster.ts`, shared by the service and the card preview. 30 files / 15 MB.
- Compress: **server pipeline** (Vercel Blob + Python). Local `next dev` merge/split/edit work without env; compress needs Blob token + Vercel Python.

Vercel project root is `frontend/` (`vercel.json` lives there).

## Layout

| Path | Role |
|---|---|
| `app/` | App Router pages + Next API routes |
| `api/compress-pdf.py` | Vercel **Python** function (not App Router) |
| `app/api/get-upload-url/` | Next route: Blob client-upload tokens |
| `app/api/blob-download/` | Next route: proxy private compress outputs |
| `hook/` | React hooks (**singular**; not `hooks/`) |
| `service/` | PDF/ZIP logic |
| `worker/preview.worker.ts` | pdf.js first-page thumbnails |
| `components/layout/PdfToolLayout.tsx` | Shared upload/work/result shell |
| `tests/` | Vitest, node env, `*.test.ts` only |

`@/*` maps to `frontend/*`. shadcn `components.json` aliases `hooks` → `@/hooks`; that path is wrong — import `@/hook/...`.

## Tool wiring

Pages compose `usePdfFiles` + a tool hook + `PdfToolLayout`.

Defaults in `constants/index.ts`: 10 files, **10 MB**. Compress page overrides to **5 files / 25 MB** to match Python `MAX_SOURCE_BYTES`.

Tool output contract is `types/toolResult.ts` (`single` / `multi` / `zip`). Always go through `useManagedToolResult` so blob: URLs are revoked. ZIP is a hand-rolled store (`service/zipService.ts`), no compression lib; warn at 80 MB.

Shared processing abort helpers: `service/processing.ts` (`AbortError` name).

Previews: `worker/preview.worker.ts` loads pdf.js worker from jsdelivr at **hardcoded 5.2.133**. Production CSP in `next.config.ts` must allow that CDN for `script-src`, `script-src-elem`, `worker-src`, and `connect-src`.

## Compress pipeline

1. Browser uploads PDF via `@vercel/blob/client` to pathname `compress-inputs/YYYY/MM/DD/...pdf` using `/api/get-upload-url`.
2. POST `/api/compress-pdf` with `{ sourceBlobUrl, level, originalFilename }`. Levels: `recommended` \| `less`.
3. Python (`pikepdf` + Pillow) writes `compress-outputs/...` and best-effort deletes the source blob.
4. Private output URLs download through `/api/blob-download?url=...` (only `*.blob.vercel-storage.com` + `/compress-outputs/`).

Python function: 1024 MB, 30 s Vercel limit, internal 25 s budget. Do not move this file into `app/api/`. Keep Blob path prefixes and host suffix checks in sync across TS + Python.

`NEXT_PUBLIC_COMPRESS_SOURCE_UPLOAD_ACCESS=private` only works with a private Blob store.

## Env (frontend `.env.local`)

Required for compress: `BLOB_READ_WRITE_TOKEN`.

Optional: `UPLOAD_API_ALLOWED_ORIGINS`, `COMPRESS_API_ALLOWED_ORIGINS` (comma-separated). Unset → **only** `http://localhost:3000` and `127.0.0.1:3000`. Production origins must be set or browser Origin checks 403.

Also: `COMPRESS_RATE_LIMIT_*`, `COMPRESS_OUTPUT_BLOB_ACCESS` (`public` default), `COMPRESS_DELETE_SOURCE_BLOB`, `NEXT_PUBLIC_COMPRESS_SOURCE_UPLOAD_ACCESS`.

Never commit `.env*` (gitignored). Do not add `api/__pycache__/` (one pyc is already tracked).

## Style / lint

ESLint is `next/core-web-vitals` + `next/typescript` with unused-vars, `any`, and unescaped-entities **off**. Tailwind v4 via `@import "tailwindcss"` in `app/globals.css`; no `tailwind.config`. No Prettier/Biome. Prefer 4-space indent in TS/TSX.
