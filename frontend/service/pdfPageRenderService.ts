import { ProtectedPdfError } from '@/lib/pdfEncryption';
import { PDFJS_WORKER_SRC } from '@/lib/pdfjsWorker';
import type { PageLayout } from '@/types/editOverlay';

const MAX_CANVAS_PIXELS = 16 * 1024 * 1024;

type PdfjsModule = typeof import('pdfjs-dist');
type PdfDocument = Awaited<ReturnType<PdfjsModule['getDocument']>['promise']>;
type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>;

let pdfjsLoader: Promise<PdfjsModule> | null = null;

const getPdfjs = (): Promise<PdfjsModule> => {
    if (!pdfjsLoader) {
        pdfjsLoader = import('pdfjs-dist').then((pdfjs) => {
            pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
            return pdfjs;
        });
    }
    return pdfjsLoader;
};

const toViewBox = (view: unknown): [number, number, number, number] => {
    if (!Array.isArray(view) || view.length < 4)
        return [0, 0, 612, 792];
    return [
        Number(view[0]) || 0,
        Number(view[1]) || 0,
        Number(view[2]) || 612,
        Number(view[3]) || 792,
    ];
};

const isEncrypted = async (pdf: PdfDocument): Promise<boolean> => {
    try {
        const { info } = await pdf.getMetadata();
        return Boolean((info as { EncryptFilterName?: string | null } | null)?.EncryptFilterName);
    } catch {
        return false;
    }
};

const isRenderCancelled = (error: unknown, signal?: AbortSignal): boolean => {
    if (signal?.aborted)
        return true;
    return error instanceof Error && error.name === 'RenderingCancelledException';
};

export class PdfPageRenderer {
    private document: PdfDocument | null = null;
    private pages = new Map<number, PdfPage>();
    private destroyed = false;

    async load(data: Uint8Array): Promise<PageLayout[]> {
        this.destroy();
        this.destroyed = false;

        const pdfjs = await getPdfjs();
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);

        let loaded: PdfDocument;
        try {
            loaded = await pdfjs.getDocument({
                data: copy,
                useSystemFonts: true,
            }).promise;
        } catch (error) {
            // pdf.js asks for a password when the file has an open password.
            if (error instanceof Error && error.name === 'PasswordException')
                throw new ProtectedPdfError();
            throw error;
        }

        // pdf.js opens owner-restricted files by itself and renders them, but the flatten step
        // cannot rewrite an encrypted file. This is the last check, on pdf.js' own reading.
        const encrypted = await isEncrypted(loaded);

        if (this.destroyed) {
            loaded.destroy();
            throw new Error('Renderer was cancelled.');
        }
        if (encrypted) {
            loaded.destroy();
            throw new ProtectedPdfError();
        }

        this.document = loaded;
        const layouts: PageLayout[] = [];

        for (let pageNumber = 1; pageNumber <= loaded.numPages; pageNumber++) {
            const page = await loaded.getPage(pageNumber);
            if (this.destroyed) {
                page.cleanup();
                throw new Error('Renderer was cancelled.');
            }
            const viewport = page.getViewport({ scale: 1 });
            layouts.push({
                pageIndex: pageNumber - 1,
                width: viewport.width,
                height: viewport.height,
                rotation: viewport.rotation,
                viewBox: toViewBox(page.view),
                userUnit: viewport.userUnit || 1,
            });
            page.cleanup();
        }

        return layouts;
    }

    async renderPage(
        pageIndex: number,
        canvas: HTMLCanvasElement,
        scale: number,
        signal?: AbortSignal
    ): Promise<void> {
        if (signal?.aborted)
            return;

        const page = await this.ensurePage(pageIndex);
        this.evictFarPages(pageIndex);

        let outputScale = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const viewport = page.getViewport({ scale });
        const cssWidth = Math.max(1, viewport.width);
        const cssHeight = Math.max(1, viewport.height);
        let pixelWidth = cssWidth * outputScale;
        let pixelHeight = cssHeight * outputScale;
        const pixels = pixelWidth * pixelHeight;
        if (pixels > MAX_CANVAS_PIXELS) {
            outputScale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
            pixelWidth = cssWidth * outputScale;
            pixelHeight = cssHeight * outputScale;
        }

        const context = canvas.getContext('2d');
        if (!context)
            throw new Error('Failed to get canvas context.');

        canvas.width = Math.max(1, Math.round(pixelWidth));
        canvas.height = Math.max(1, Math.round(pixelHeight));
        canvas.style.width = `${Math.max(1, Math.round(cssWidth))}px`;
        canvas.style.height = `${Math.max(1, Math.round(cssHeight))}px`;

        context.setTransform(outputScale, 0, 0, outputScale, 0, 0);
        context.clearRect(0, 0, cssWidth, cssHeight);

        const task = page.render({
            canvasContext: context,
            viewport,
        });

        const abort = () => {
            try {
                task.cancel();
            } catch {
                // ignore
            }
        };
        signal?.addEventListener('abort', abort, { once: true });

        try {
            await task.promise;
        } catch (error) {
            if (isRenderCancelled(error, signal))
                return;
            throw error;
        } finally {
            signal?.removeEventListener('abort', abort);
        }
    }

    async renderThumbnail(pageIndex: number, width = 88): Promise<string> {
        const pageNumber = pageIndex + 1;
        let page = this.pages.get(pageNumber);
        let ephemeral = false;
        if (!page) {
            if (!this.document)
                throw new Error('PDF is not loaded.');
            page = await this.document.getPage(pageNumber);
            ephemeral = true;
        }

        try {
            const base = page.getViewport({ scale: 1 });
            const scale = width / Math.max(1, base.width);
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d');
            if (!context)
                throw new Error('Failed to get thumbnail canvas context.');

            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            await page.render({
                canvasContext: context,
                viewport,
            }).promise;

            return canvas.toDataURL('image/jpeg', 0.72);
        } finally {
            if (ephemeral) {
                try {
                    page.cleanup();
                } catch {
                    // ignore
                }
            }
        }
    }

    private async ensurePage(pageIndex: number): Promise<PdfPage> {
        const pageNumber = pageIndex + 1;
        const cached = this.pages.get(pageNumber);
        if (cached)
            return cached;
        if (!this.document)
            throw new Error('PDF is not loaded.');

        const page = await this.document.getPage(pageNumber);
        if (this.destroyed) {
            page.cleanup();
            throw new Error('Renderer was cancelled.');
        }
        this.pages.set(pageNumber, page);
        return page;
    }

    private evictFarPages(keepIndex: number) {
        for (const [pageNumber, page] of this.pages) {
            if (Math.abs((pageNumber - 1) - keepIndex) <= 1)
                continue;
            try {
                page.cleanup();
            } catch {
                // ignore
            }
            this.pages.delete(pageNumber);
        }
    }

    destroy() {
        this.destroyed = true;
        this.pages.forEach((page) => {
            try {
                page.cleanup();
            } catch {
                // ignore
            }
        });
        this.pages.clear();
        if (this.document) {
            try {
                this.document.destroy();
            } catch {
                // ignore
            }
        }
        this.document = null;
    }
}
