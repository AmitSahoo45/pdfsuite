import { PDFArray, PDFDict, PDFName, PDFRef, PDFStream, type PDFContext, type PDFObject, type PDFPage } from 'pdf-lib';

import { contentOf, namesIn, pageContent } from './contentStream';

const name = PDFName.of;

/** The lists in the resources of a page that lead to drawings. Fonts stay, because the form needs them as well. */
const LISTS = ['XObject', 'Pattern', 'ExtGState', 'Properties'].map(name);
const PROPERTIES = name('Properties');
/** Entries that lead away from what a drawing shows. */
const AWAY = new Set(['Resources', 'Parent', 'P', 'Pg', 'A', 'AA', 'Dest', 'Popup', 'IRT', 'PieceInfo', 'OC'].map(name));
const LAYERS: (PDFObject | undefined)[] = [name('OCG'), name('OCMD')];

/** Resource lists to look a name up in, the closest first. */
type Scope = PDFDict[];

const isForm = (stream: PDFStream) => stream.dict.get(name('Subtype')) === name('Form') || stream.dict.has(name('BBox'));
const isPicture = (stream: PDFStream) => stream.dict.get(name('Subtype')) === name('Image');

/**
 * Finds out which drawings belong to which page. Many programs give all pages one list with the pictures of
 * the whole file, and forms and fields point to that list too, so a copied page would bring all of them along.
 */
export const readDrawings = (context: PDFContext, pages: PDFPage[], annotations: PDFDict[][], formResources: PDFDict | undefined) => {
    const lists = new Set<PDFObject>();
    const scopes = new Map<PDFDict, Scope>();
    const scopeOf = (own: PDFObject | undefined, outer: Scope): Scope => {
        if (!(own instanceof PDFDict)) return outer;
        if (!scopes.has(own)) scopes.set(own, [own]);
        return scopes.get(own)!;
    };
    const listIn = (resources: PDFDict, key: PDFName): PDFDict | undefined => {
        const list = resources.lookup(key);
        return list instanceof PDFDict ? list : undefined;
    };
    if (formResources) LISTS.forEach((key) => lists.add(listIn(formResources, key)!));

    /** Collects pictures and drawings. With `all`, those that are listed; without, only those that the content names. */
    const collector = (all: boolean) => {
        const found = new Set<PDFObject>();
        const seen = new Map<PDFObject, Set<Scope>>();
        const isNew = (object: PDFObject, scope: Scope) => {
            const before = seen.get(object) ?? new Set();
            seen.set(object, before);
            return !before.has(scope) && Boolean(before.add(scope));
        };

        const draw = (read: () => Uint8Array, scope: Scope) => {
            let named: Set<PDFName> | null = null;
            try {
                if (!all) named = namesIn(read());
            } catch {
                // Content that cannot be read here may draw everything on its list.
            }
            for (const resources of scope) {
                for (const key of LISTS) {
                    const list = listIn(resources, key);
                    if (!list) continue;
                    lists.add(list);
                    for (const [entry, value] of list.entries()) {
                        if (named && !named.has(entry)) continue;
                        // What is written about a part of the text can repeat that text. Layers belong to the whole file.
                        const about = key === PROPERTIES ? context.lookup(value) : undefined;
                        if (about instanceof PDFDict && !LAYERS.includes(about.get(name('Type')))) found.add(value);
                        else follow(value, scope);
                    }
                }
                // The letters of these fonts are drawings themselves.
                for (const [entry, value] of listIn(resources, name('Font'))?.entries() ?? []) {
                    const font = context.lookup(value);
                    if ((named && !named.has(entry)) || !(font instanceof PDFDict) || font.get(name('Subtype')) !== name('Type3')) continue;
                    const inside = scopeOf(font.lookup(name('Resources')), scope);
                    const letters = font.lookup(name('CharProcs'));
                    if (!(letters instanceof PDFDict) || !isNew(font, inside)) continue;
                    if (all) draw(() => new Uint8Array(), inside);
                    else letters.values().map((letter) => context.lookup(letter)).forEach((letter) => { if (letter instanceof PDFStream) draw(() => contentOf(letter), inside); });
                }
            }
        };

        const follow = (value: PDFObject | undefined, scope: Scope): void => {
            const object = context.lookup(value);
            if (!object || !(object instanceof PDFDict || object instanceof PDFArray || object instanceof PDFStream) || !isNew(object, scope)) return;
            if (object instanceof PDFArray) {
                object.asArray().forEach((entry) => follow(entry, scope));
                return;
            }
            const dict = object instanceof PDFStream ? object.dict : object;
            dict.entries().forEach(([key, entry]) => { if (!AWAY.has(key)) follow(entry, scope); });
            if (!(object instanceof PDFStream)) return;
            if (value instanceof PDFRef && (isForm(object) || isPicture(object))) found.add(value);
            if (isForm(object)) draw(() => contentOf(object), scopeOf(dict.lookup(name('Resources')), scope));
        };
        return { found, draw, follow };
    };

    const scopeOfPage = (index: number) => scopeOf(pages[index].node.Resources(), []);
    const followAnnotations = (index: number, { follow }: ReturnType<typeof collector>) => {
        const scope = [...scopeOfPage(index), ...(formResources ? [formResources] : [])];
        annotations[index].forEach((item) => follow(item, scope));
    };

    // What pages could draw, going by their lists. Pages often share one, so it is read once.
    const byScope = new Map<Scope, Set<PDFObject>>();
    const listed = pages.map((_, index) => {
        const scope = scopeOfPage(index);
        if (!byScope.has(scope)) {
            const page = collector(true);
            page.draw(() => new Uint8Array(), scope);
            byScope.set(scope, page.found);
        }
        const around = collector(true);
        followAnnotations(index, around);
        return [byScope.get(scope)!, around.found];
    });
    const count = (indices: Iterable<number>) => {
        const times = new Map<PDFObject, number>();
        for (const index of indices) for (const refs of listed[index]) for (const ref of refs) times.set(ref, (times.get(ref) ?? 0) + 1);
        return times;
    };
    const everywhere = count(pages.keys());

    // What pages do draw. This reads their whole content, so it waits until somebody asks.
    const drawn = new Map<number, Set<PDFObject>>();
    const drawnOn = (index: number): Set<PDFObject> => {
        if (!drawn.has(index)) {
            const page = collector(false);
            page.draw(() => pageContent(pages[index]), scopeOfPage(index));
            followAnnotations(index, page);
            drawn.set(index, page.found);
        }
        return drawn.get(index)!;
    };

    /**
     * The drawings that other pages list and none of the `chosen` ones uses. Leaves out those that the chosen
     * pages do not even list, unless `withRest` says that other parts of the file are copied and may lead there.
     */
    const foreignTo = (chosen: Set<number>, withRest: boolean): PDFObject[] => {
        const here = count(chosen);
        const shared = [...(withRest ? everywhere : here).keys()].filter((ref) => everywhere.get(ref)! > (here.get(ref) ?? 0));
        if (shared.length === 0) return [];
        const open = new Set(shared);
        for (const index of chosen) {
            if (listed[index].some((refs) => shared.some((ref) => refs.has(ref)))) drawnOn(index).forEach((ref) => open.delete(ref));
        }
        return [...open];
    };

    return { foreignTo, lists };
};
