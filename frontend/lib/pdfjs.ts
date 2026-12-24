import { addMissing } from './addMissing.mjs';
import { MAX_CANVAS_PIXELS, createCanvas, get2d, prepareCanvas, type AnyCanvas } from './canvas';
import { readChosen } from './chosenFile';
import { ConnectionError } from './connection';
import { ENGINES, assetBase, loadAsset, runsInNode } from './engineAssets';
import { yieldToPage } from './yieldToPage';

export type PdfjsModule = typeof import('pdfjs-dist');
export type PdfjsDocument = Awaited<ReturnType<PdfjsModule['getDocument']>['promise']>;
export type PdfjsPage = Awaited<ReturnType<PdfjsDocument['getPage']>>;

const onPage = typeof document !== 'undefined';
const inWorker = !onPage && !runsInNode;

/** Bytes of the largest picture that is drawn as it is on the screen: an A4 page at 300 dpi. A finer scan is made smaller in the worker. */
const SCREEN_PICTURE = 4 * 9_000_000;

let loader: Promise<PdfjsModule> | null = null;

export const loadPdfjs = (): Promise<PdfjsModule> => {
    loader ??= (async () => {
        await prepareCanvas();
        if (runsInNode) return import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfjsModule>;
        addMissing();
        return import('pdfjs-dist');
    })().catch((error) => {
        // The next file tries again.
        loader = null;
        throw error;
    });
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

interface Engine {
    worker: InstanceType<PdfjsModule['PDFWorker']>;
    /** Files that are being opened. pdf.js would wait for ever when its worker is gone. */
    opening: Set<(error: Error) => void>;
}

let engine: Engine | null = null;

/**
 * One worker reads all files. Starting one takes longer than reading a small file. And inside a worker, pdf.js would
 * look for `window`, fail, and run its engine in place, where its messages mix with ours.
 */
const engineOf = ({ PDFWorker }: PdfjsModule): Engine => {
    if (engine) return engine;
    const port = new Worker(`${ENGINES.pdfjs}/pdf.worker.min.mjs`, { type: 'module' });
    const own: Engine = { worker: new PDFWorker({ port: port as unknown as null }), opening: new Set() };
    port.addEventListener('error', ({ message }) => {
        if (engine === own) engine = null;
        // Without a message the worker never arrived.
        const problem = message ? new Error(message) : new ConnectionError('The part that reads PDFs could not be downloaded. Check your connection and try again.');
        own.opening.forEach((fail) => fail(problem));
        own.opening.clear();
        if (!message) port.terminate();
    });
    engine = own;
    return own;
};

/** Gets everything that opening a file needs, before there is a file. */
export const warmPdfjs = async (): Promise<void> => {
    engineOf(await loadPdfjs());
    // Pictures with a colour profile need these two, and the worker stands still while it fetches them.
    await Promise.all(['wasm/qcms_bg.wasm', 'iccs/CGATS001Compat-v2-micro.icc'].map((path) => loadAsset(`${ENGINES.pdfjs}/${path}`)));
};

/** With `textOnly`, pictures are not read. That is much faster where only the letters count, but such pages must not be drawn. */
export const openPdfjs = async (source: Uint8Array | Blob, password?: string, textOnly = false): Promise<PdfjsDocument> => {
    const pdfjs = await loadPdfjs();
    // pdf.js hands the bytes to its worker, so it gets a copy of an array that someone else holds.
    const data = source instanceof Blob ? new Uint8Array(await readChosen(source)) : source.slice();
    const shared = runsInNode ? null : engineOf(pdfjs);
    const task = pdfjs.getDocument({
        data,
        password,
        verbosity: 0,
        ...(textOnly ? { maxImageSize: 0 } : {}),
        useSystemFonts: !runsInNode,
        isEvalSupported: false,
        // Our copy of the worker lets the browser decode JPEG, see scripts/vendor.mjs.
        isImageDecoderSupported: !runsInNode,
        ...(onPage ? { canvasMaxAreaInBytes: SCREEN_PICTURE } : {}),
        cMapUrl: assetBase(`${ENGINES.pdfjs}/cmaps/`),
        cMapPacked: true,
        standardFontDataUrl: assetBase(`${ENGINES.pdfjs}/standard_fonts/`),
        wasmUrl: assetBase(`${ENGINES.pdfjs}/wasm/`),
        iccUrl: assetBase(`${ENGINES.pdfjs}/iccs/`),
        ...(shared ? { worker: shared.worker } : {}),
        ...(inWorker ? {
            ownerDocument: workerDocument() as unknown as HTMLDocument,
            CanvasFactory: WorkerCanvasFactory,
            FilterFactory: WorkerFilterFactory,
            useWorkerFetch: true,
        } : {}),
    });
    if (!shared) return task.promise;
    return new Promise((resolve, reject) => {
        shared.opening.add(reject);
        task.promise.then(resolve, reject).finally(() => shared.opening.delete(reject));
    });
};

/** Opened without a password, although it is encrypted: whoever made the file limited what may be done with it. */
export const hasLimits = async (doc: PdfjsDocument): Promise<boolean> => {
    const { info } = await doc.getMetadata();
    return Boolean((info as { EncryptFilterName?: string | null }).EncryptFilterName);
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
    const task = page.render({
        canvasContext: context as unknown as CanvasRenderingContext2D,
        viewport,
        background: background === 'transparent' ? 'rgba(0,0,0,0)' : undefined,
        annotationMode: withoutAnnotations ? pdfjs.AnnotationMode.DISABLE : pdfjs.AnnotationMode.ENABLE,
        // Draws in tabs that are not in front as well.
        intent: 'print',
    });
    // With this intent, pdf.js draws the whole page in one go, and a map with many lines would freeze the screen.
    if (onPage) task.onContinue = yieldToPage;
    await task.promise;
    return { canvas, scale: used };
};
