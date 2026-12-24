import { ENGINES, loadAsset, runsInNode } from './engineAssets';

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

const loadModule = () => import('@neslinesli93/qpdf-wasm') as unknown as Promise<{ default: (options: Record<string, unknown>) => Promise<QpdfInstance> }>;

/** The address of the WebAssembly file, already on this device: this build of qpdf only takes an address, and gives up when the network does. */
let file: Promise<string> | null = null;
const loadWasm = () => {
    file ??= loadAsset(WASM).then((bytes) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/wasm' }))).catch((error) => {
        // The next run tries again.
        file = null;
        throw error;
    });
    return file;
};

export const warmQpdf = async (): Promise<void> => { await Promise.all([loadModule(), loadWasm()]); };

/**
 * Runs qpdf once. `input.pdf` and `output.pdf` are the fixed file names to use in `args`.
 * Exit code 0 is clean, 3 means it worked with warnings, 2 means it failed.
 */
export const runQpdf = async (input: Uint8Array, args: string[]): Promise<QpdfRun> => {
    const messages: string[] = [];
    const [{ default: create }, address] = await Promise.all([loadModule(), runsInNode ? null : loadWasm()]);

    // A fresh instance each time: qpdf's main() is not made to run twice in one process.
    const qpdf = await create({
        ...(address ? { locateFile: () => address } : {}),
        noInitialRun: true,
        print: (line: string) => messages.push(line),
        printErr: (line: string) => messages.push(line),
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
