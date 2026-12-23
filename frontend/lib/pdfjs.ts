import { MAX_CANVAS_PIXELS, createCanvas, get2d, prepareCanvas, type AnyCanvas } from './canvas';
import { assetBase, runsInNode } from './engineAssets';

export type PdfjsModule = typeof import('pdfjs-dist');
export type PdfjsDocument = Awaited<ReturnType<PdfjsModule['getDocument']>['promise']>;
export type PdfjsPage = Awaited<ReturnType<PdfjsDocument['getPage']>>;

export const PDFJS_WORKER_SRC = '/vendor/pdfjs/pdf.worker.min.mjs';

const inWorker = typeof document === 'undefined' && !runsInNode;

let loader: Promise<PdfjsModule> | null = null;

export const loadPdfjs = (): Promise<PdfjsModule> => {
    loader ??= (async () => {
        await prepareCanvas();
        if (runsInNode) return import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfjsModule>;
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
        return pdfjs;
    })();
    return loader;
};

class WorkerCanvasFactory {
    create(width: number, height: number) {
        const canvas = createCanvas(width, height);
        return { canvas, context: get2d(canvas) };
    }

    reset(target: { canvas: AnyCanvas }, width: number, height: number) {
        target.canvas.width = width;
        target.canvas.height = height;
    }

    destroy(target: { canvas: AnyCanvas | null; context: unknown }) {
        if (target.canvas) {
            target.canvas.width = 0;
            target.canvas.height = 0;
        }
        target.canvas = null;
        target.context = null;
    }
}

/** SVG filters do not exist in a worker; pages that use them render without the filter. */
class WorkerFilterFactory {
    addFilter() { return 'none'; }
    addHCMFilter() { return 'none'; }
    addAlphaFilter() { return 'none'; }
    addLuminosityFilter() { return 'none'; }
    addHighlightHCMFilter() { return 'none'; }
    destroy() { }
}

/** pdf.js only asks its document for a font set and canvases. */
const workerDocument = () => ({
    fonts: (self as unknown as { fonts: FontFaceSet }).fonts,
    createElement: (tag: string) => (tag === 'canvas' ? createCanvas(1, 1) : { style: {}, remove() { } }),
});

let engine: InstanceType<PdfjsModule['PDFWorker']> | null = null;

/**
 * Inside a worker pdf.js looks for `window`, fails, and then runs its engine in place, where its messages
 * mix with ours. A worker of our own avoids that; all files of one run share it.
 */
const engineOf = ({ PDFWorker }: PdfjsModule) => {
    engine ??= new PDFWorker({ port: new Worker(PDFJS_WORKER_SRC, { type: 'module' }) as unknown as null });
    return engine;
};

export const openPdfjs = async (data: Uint8Array, password?: string): Promise<PdfjsDocument> => {
    const pdfjs = await loadPdfjs();
    // pdf.js hands the buffer to its own worker, so it always gets a copy.
    const task = pdfjs.getDocument({
        data: data.slice(),
        password,
        verbosity: 0,
        useSystemFonts: !runsInNode,
        isEvalSupported: false,
        cMapUrl: assetBase('/vendor/pdfjs/cmaps/'),
        cMapPacked: true,
        standardFontDataUrl: assetBase('/vendor/pdfjs/standard_fonts/'),
        wasmUrl: assetBase('/vendor/pdfjs/wasm/'),
        iccUrl: assetBase('/vendor/pdfjs/iccs/'),
        ...(inWorker ? {
            worker: engineOf(pdfjs),
            ownerDocument: workerDocument() as unknown as HTMLDocument,
            CanvasFactory: WorkerCanvasFactory,
            FilterFactory: WorkerFilterFactory,
            useWorkerFetch: true,
        } : {}),
    });
    return task.promise;
};

export interface RenderOptions {
    /** Pixels per PDF point. */
    scale: number;
    background?: string;
    /** Leave form fields and annotations out, for tools that draw them again. */
    withoutAnnotations?: boolean;
}

/** Draws one page to a new canvas, reducing the scale when the page would be too large to hold. */
export const renderPdfjsPage = async (page: PdfjsPage, { scale, background, withoutAnnotations }: RenderOptions): Promise<{ canvas: AnyCanvas; scale: number }> => {
    const pdfjs = await loadPdfjs();
    const base = page.getViewport({ scale: 1 });
    const limit = Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height));
    const used = Math.min(scale, limit);
    const viewport = page.getViewport({ scale: used });
    const canvas = createCanvas(viewport.width, viewport.height);
    const context = get2d(canvas);
    if (background !== 'transparent') {
        context.fillStyle = background ?? '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
    }
    await page.render({
        canvasContext: context as unknown as CanvasRenderingContext2D,
        viewport,
        background: background === 'transparent' ? 'rgba(0,0,0,0)' : undefined,
        annotationMode: withoutAnnotations ? pdfjs.AnnotationMode.DISABLE : pdfjs.AnnotationMode.ENABLE,
        intent: 'print',
    }).promise;
    return { canvas, scale: used };
};
