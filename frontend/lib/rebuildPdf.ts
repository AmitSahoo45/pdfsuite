import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFName, PDFParser, PDFRef, type PDFObject } from 'pdf-lib';
import { savePdf } from './savePdf';

const name = PDFName.of;
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];

const isDictOf = (object: PDFObject | undefined, type: string): object is PDFDict =>
    object instanceof PDFDict && object.get(name('Type')) === name(type);

/**
 * Reads every object that is still whole and writes a new file around them. Cut-off downloads have
 * lost their index and often the page list too, so the page list is made again when it is missing.
 */
export const rebuildFromObjects = async (bytes: Uint8Array): Promise<Uint8Array> => {
    // A closing keyword ends the object that was cut in half, so the parser can step over it.
    const closed = new Uint8Array(bytes.length + 8);
    closed.set(bytes);
    closed.set(new TextEncoder().encode('\nendobj\n'), bytes.length);

    const parser = PDFParser.forBytesWithOptions(closed, Infinity, false);
    const { context } = parser as unknown as { context: PDFContext };
    const { warn } = console;
    console.warn = () => { };
    try {
        await parser.parseDocument();
    } catch {
        // Whatever was read before the damage is still in the context.
    } finally {
        console.warn = warn;
    }
    if (context.trailerInfo.Encrypt) throw new Error('Locked file');

    const objects = context.enumerateIndirectObjects();
    const pages = objects.filter(([, object]) => isDictOf(object, 'Page')) as [PDFRef, PDFDict][];
    let catalog = objects.find(([, object]) => isDictOf(object, 'Catalog')) as [PDFRef, PDFDict] | undefined;
    if (pages.length === 0) throw new Error('No pages');

    const tree = catalog ? context.lookup(catalog[1].get(name('Pages'))) : undefined;
    if (!isDictOf(tree, 'Pages')) {
        const kids = PDFArray.withContext(context);
        const root = context.obj({ Type: 'Pages', Count: pages.length });
        const rootRef = context.register(root);
        for (const [ref, page] of pages) {
            for (const key of INHERITED) {
                let parent = context.lookup(page.get(name('Parent')));
                for (let depth = 0; !page.has(name(key)) && parent instanceof PDFDict && depth < 20; depth += 1) {
                    const value = parent.get(name(key));
                    if (value) page.set(name(key), value);
                    parent = context.lookup(parent.get(name('Parent')));
                }
            }
            if (!page.has(name('MediaBox'))) page.set(name('MediaBox'), context.obj([0, 0, 595.28, 841.89]));
            page.set(name('Parent'), rootRef);
            kids.push(ref);
        }
        root.set(name('Kids'), kids);
        const dict = catalog?.[1] ?? context.obj({ Type: 'Catalog' });
        dict.set(name('Pages'), rootRef);
        catalog ??= [context.register(dict), dict];
    }
    context.trailerInfo.Root = catalog![0];

    const Document = PDFDocument as unknown as new (context: PDFContext, ignoreEncryption: boolean, updateMetadata: boolean) => PDFDocument;
    return savePdf(new Document(context, true, false), { updateFieldAppearances: false, addDefaultPage: false });
};
