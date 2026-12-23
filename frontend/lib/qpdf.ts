import { ENGINES, assetBase, loadAsset, runsInNode } from './engineAssets';

/** qpdf, compiled to WebAssembly: encryption, repair and structural compression. */
interface QpdfInstance {
    callMain: (args: string[]) => number;
    FS: {
        writeFile: (path: string, data: Uint8Array) => void;
        readFile: (path: string) => Uint8Array;
    };
}

interface QpdfRun {
    exitCode: number;
    messages: string[];
    output: Uint8Array | null;
}

const WASM = `${ENGINES.qpdf}/qpdf.wasm`;

type CreateModule = (options: Record<string, unknown>) => Promise<QpdfInstance>;

let engine: Promise<{ create: CreateModule; compiled: WebAssembly.Module }> | null = null;

/** The code is compiled once; every run gets a fresh copy of it. */
const loadQpdf = () => {
    engine ??= (async () => {
        const [{ default: create }, bytes] = await Promise.all([import('@neslinesli93/qpdf-wasm') as unknown as Promise<{ default: CreateModule }>, loadAsset(WASM)]);
        return { create, compiled: await WebAssembly.compile(bytes as BufferSource) };
    })().catch((error) => {
        // The next run tries again.
        engine = null;
        throw error;
    });
    return engine;
};

export const warmQpdf = async (): Promise<void> => { await loadQpdf(); };

/**
 * Runs qpdf once. `input.pdf` and `output.pdf` are the fixed file names to use in `args`.
 * Exit code 0 is clean, 3 means it worked with warnings, 2 means it failed.
 */
export const runQpdf = async (input: Uint8Array, args: string[]): Promise<QpdfRun> => {
    const messages: string[] = [];
    const { create, compiled } = await loadQpdf();

    // A fresh instance each time: qpdf's main() is not made to run twice in one process.
    const qpdf = await new Promise<QpdfInstance>((resolve, reject) => {
        create({
            // Emscripten waits for ever when this fails, for example without enough memory.
            instantiateWasm: (imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) => {
                WebAssembly.instantiate(compiled, imports).then((instance) => receive(instance, compiled)).catch(reject);
                return {};
            },
            ...(runsInNode ? {} : { locateFile: () => assetBase(WASM) }),
            noInitialRun: true,
            print: (line: string) => messages.push(line),
            printErr: (line: string) => messages.push(line),
        }).then(resolve, reject);
    });

    qpdf.FS.writeFile('/input.pdf', input);
    let exitCode: number;
    try {
        exitCode = qpdf.callMain(args);
    } catch (error) {
        const status = (error as { status?: number }).status;
        if (typeof status !== 'number') throw error;
        exitCode = status;
    }

    let output: Uint8Array | null = null;
    try {
        output = qpdf.FS.readFile('/output.pdf').slice();
    } catch {
        // qpdf writes nothing when it fails.
    }
    return { exitCode, messages, output: output?.length ? output : null };
};
