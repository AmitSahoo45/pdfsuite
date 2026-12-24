import {
    PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFObjectCopier, PDFPage, PDFPageLeaf, PDFRef, PDFString,
    type PDFDocument, type PDFObject,
} from 'pdf-lib';

import { hasDigitalSignature } from './digitalSignature';
import { readDrawings } from './pageDrawings';

const name = PDFName.of;

/** Page entries that lead to data of other pages: articles, print records, and what the program that made the file keeps for itself. */
const BEYOND_THE_PAGE = ['B', 'DPart', 'PieceInfo'];
/** What a place on a page takes over from the form field it belongs to. */
const FROM_FIELD = ['FT', 'Ff', 'T', 'TU', 'V', 'DV', 'DA', 'Q', 'MaxLen', 'Opt'];
/** Parts of a document that count or chain its pages. Bookmarks are among them, and are written anew. */
const ABOUT_ORDER = ['Type', 'Pages', 'Outlines', 'PageLabels', 'Threads', 'DPartRoot'];
/** What a signature allows, and the proof that it is valid. Neither counts in a new file. */
const ABOUT_SIGNATURE = ['Perms', 'DSS'];
/** Parts that say nothing about single pages, so they can stay when a page is left out. */
const GENERAL = ['AcroForm', 'Names', 'Lang', 'Metadata', 'OCProperties', 'OutputIntents', 'ViewerPreferences', 'PageLayout', 'PageMode', 'AF', 'Extensions', 'Version'];

interface Bookmark {
    item: PDFDict;
    inside: Bookmark[];
}

const dictOf = (dict: PDFDict | undefined, key: string): PDFDict | undefined => {
    const value = dict?.lookup(name(key));
    return value instanceof PDFDict ? value : undefined;
};

const listOf = (dict: PDFDict | undefined, key: string): PDFObject[] => {
    const value = dict?.lookup(name(key));
    return value instanceof PDFArray ? value.asArray() : [];
};

const isWidget = (item: PDFObject | undefined): item is PDFDict => item instanceof PDFDict && item.get(name('Subtype')) === name('Widget');

/** Cuts a place on a page loose from its form field, because the field also leads to its places on other pages. */
const detach = (widget: PDFDict) => {
    const seen = new Set<PDFDict>();
    for (let field = dictOf(widget, 'Parent'); field && !seen.has(field); field = dictOf(field, 'Parent')) {
        seen.add(field);
        for (const key of FROM_FIELD.map(name)) {
            const value = field.get(key);
            if (value && !widget.has(key)) widget.set(key, value);
        }
    }
    widget.delete(name('Parent'));
};

/**
 * Reads the pages of a document, to copy them into other documents. pdf-lib's own copyPages follows every
 * reference, so a single link brings along the whole page it leads to, even when that page was left out.
 * Changes `source` on the way, so do not save it afterwards.
 */
export const openPages = (source: PDFDocument) => {
    const { context, catalog } = source;
    /** Whether somebody signed the file with a certificate. No copy of its pages keeps that valid. */
    const signed = hasDigitalSignature(source);
    const pages = source.getPages();
    const pageRefs = new Set<PDFObject>(pages.map(({ ref }) => ref));

    const places = new Map<string, PDFObject>();
    dictOf(catalog, 'Dests')?.entries().forEach(([key, value]) => places.set(key.decodeText(), value));
    const readPlaces = (node: PDFObject | undefined) => {
        if (!(node instanceof PDFDict)) return;
        const pairs = listOf(node, 'Names');
        for (let index = 0; index + 1 < pairs.length; index += 2) {
            const key = context.lookup(pairs[index]);
            if (key instanceof PDFString || key instanceof PDFHexString) places.set(key.decodeText(), pairs[index + 1]);
        }
        listOf(node, 'Kids').forEach((kid) => readPlaces(context.lookup(kid)));
    };
    readPlaces(dictOf(dictOf(catalog, 'Names'), 'Dests'));

    /** Writes the target of a link as a reference to its page, since names and page numbers mean nothing in another file. */
    const settle = (holder: PDFDict, key: PDFName): PDFObject | null => {
        let place = holder.lookup(key);
        if (place instanceof PDFName || place instanceof PDFString || place instanceof PDFHexString) place = context.lookup(places.get(place.decodeText()));
        if (place instanceof PDFDict) place = place.lookup(name('D'));
        if (!(place instanceof PDFArray)) return null;
        const page = place.get(0);
        if (page instanceof PDFNumber && pages[page.asNumber()]) place.set(0, pages[page.asNumber()].ref);
        holder.set(key, place);
        return pageRefs.has(place.get(0)) ? place.get(0) : null;
    };

    /** The page a link or bookmark leads to: null when it does not exist, undefined when the item does something else. */
    const follow = (item: PDFDict): PDFObject | null | undefined => {
        const isJump = (action: PDFDict | undefined): action is PDFDict => action?.get(name('S')) === name('GoTo');
        const seen = new Set<PDFDict>();
        const settleActions = (value: PDFObject | undefined) => {
            const action = context.lookup(value);
            if (action instanceof PDFArray) action.asArray().forEach((entry) => settleActions(entry));
            if (!(action instanceof PDFDict) || seen.has(action)) return;
            seen.add(action);
            if (isJump(action)) {
                settle(action, name('D'));
                // The same target as a tag, which leads to the tags of all pages.
                action.delete(name('SD'));
            }
            settleActions(action.get(name('Next')));
        };
        settleActions(item.get(name('A')));
        dictOf(item, 'AA')?.values().forEach((action) => settleActions(action));
        if (item.has(name('Dest'))) return settle(item, name('Dest'));
        const action = dictOf(item, 'A');
        return isJump(action) ? settle(action, name('D')) : undefined;
    };

    // Everything that belongs to one page, and the form fields above it. Only what a copy needs is let through.
    const guarded = new Set<PDFObject>(pageRefs);
    for (const [ref, object] of context.enumerateIndirectObjects()) if (object instanceof PDFPageLeaf) guarded.add(ref);
    const annotations = pages.map(({ node }) => {
        BEYOND_THE_PAGE.forEach((key) => node.delete(name(key)));
        follow(node);
        return listOf(node, 'Annots').flatMap((entry) => {
            const item = context.lookup(entry);
            if (!(item instanceof PDFDict)) return [];
            guarded.add(entry);
            for (let field = item.get(name('Parent')); field && !guarded.has(field);) {
                guarded.add(field);
                const above = context.lookup(field);
                field = above instanceof PDFDict ? above.get(name('Parent')) : undefined;
            }
            const target = follow(item);
            return [{ entry, item, target: item.get(name('Subtype')) === name('Link') ? target : undefined }];
        });
    });
    let drawings: ReturnType<typeof readDrawings> | undefined;

    /**
     * Copies pages, in the order of `indices`, for the caller to add to `target`. Call it once per target, or
     * fonts and pictures are stored again. `withRest` also takes over the form, bookmarks, title and settings.
     */
    const copyTo = (target: PDFDocument, indices: number[], withRest = false): PDFPage[] => {
        const copier = PDFObjectCopier.for(context, target.context);
        // The copier looks here before it follows a reference, so an entry made now decides where that reference ends.
        const { traversedObjects: copies } = copier as unknown as { traversedObjects: Map<PDFObject, PDFObject> };
        const isLeftOut = (value: PDFObject | undefined) => value !== undefined && copies.get(value) === PDFNull;
        const chosen = new Set(indices);
        const allPages = chosen.size === pages.length;

        copies.set(context.trailerInfo.Root!, target.context.trailerInfo.Root!);
        guarded.forEach((entry) => copies.set(entry, PDFNull));
        chosen.forEach((index) => copies.set(pages[index].ref, target.context.nextRef()));
        const own = [...chosen].flatMap((index) => annotations[index]);
        // A link to a page that is left out goes too.
        for (const { entry, target: page } of own) if (page === undefined || (page && !isLeftOut(page))) copies.delete(entry);

        const form = withRest ? dictOf(catalog, 'AcroForm') : undefined;
        if (form) {
            const stays = (entry: PDFObject): boolean => {
                const field = context.lookup(entry);
                if (!(field instanceof PDFDict)) return false;
                const kids = listOf(field, 'Kids');
                const kept = kids.filter((kid) => stays(kid));
                if (kids.length > 0) field.set(name('Kids'), context.obj(kept));
                const keep = kids.length > 0 ? kept.length > 0 : !isLeftOut(entry) && !isLeftOut(field.get(name('P')));
                if (keep) copies.delete(entry);
                else copies.set(entry, PDFNull);
                return keep;
            };
            form.set(name('Fields'), context.obj(listOf(form, 'Fields').filter((entry) => stays(entry))));
            if (form.has(name('CO'))) form.set(name('CO'), context.obj(listOf(form, 'CO').filter((entry) => !isLeftOut(entry))));
            // A second version of the whole form, with the values of every page.
            if (!allPages) form.delete(name('XFA'));
        }
        for (const { item } of own) if (isWidget(item) && isLeftOut(item.get(name('Parent')))) detach(item);

        if (!allPages) {
            drawings ??= readDrawings(context, pages, annotations.map((items) => items.map(({ item }) => item)), dictOf(dictOf(catalog, 'AcroForm'), 'DR'));
            drawings.foreignTo(chosen, withRest).forEach((ref) => copies.set(ref, PDFNull));
        }

        const done = new Set<PDFRef>();
        const copied = indices.map((index) => {
            const { ref, node } = pages[index];
            const first = copies.get(ref) as PDFRef;
            const repeated = done.has(ref);
            const copy = repeated ? target.context.nextRef() : first;
            done.add(ref);
            const ofFirst = new Map<PDFObject, PDFObject | undefined>();
            if (repeated) {
                // An annotation belongs to one page, so it is copied again. Everything else is shared with the first copy.
                copies.set(ref, copy);
                const list = node.get(name('Annots'));
                for (const part of [list, context.lookup(list), ...annotations[index].flatMap(({ entry, item }) => [entry, item])]) {
                    if (!part || isLeftOut(part)) continue;
                    ofFirst.set(part, copies.get(part));
                    copies.delete(part);
                }
            }
            const leaf = copier.copy(node);
            // What is copied later, such as the form, leads to the first copy.
            copies.set(ref, first);
            ofFirst.forEach((copyOfFirst, part) => { if (copyOfFirst) copies.set(part, copyOfFirst); });
            target.context.assign(copy, leaf);
            const list = leaf.lookup(name('Annots'));
            if (list instanceof PDFArray) {
                for (let at = list.size() - 1; at >= 0; at -= 1) {
                    const item = target.context.lookup(list.get(at));
                    if (item === PDFNull) list.remove(at);
                    else if (repeated && isWidget(item)) detach(item);
                }
            }
            return PDFPage.of(leaf, copy, target);
        });
        /** Takes the names of what was left out off the lists. Runs last, because the form can bring a list of its own. */
        const clearLists = () => drawings?.lists.forEach((list) => {
            const copy = copies.get(list);
            if (copy instanceof PDFDict) copy.entries().forEach(([key, value]) => { if (value === PDFNull) copy.delete(key); });
        });
        if (!withRest) {
            clearLists();
            return copied;
        }

        if (!allPages) ['Dests', 'Pages', 'Templates'].forEach((key) => dictOf(catalog, 'Names')?.delete(name(key)));
        const complete = allPages && indices.length === pages.length;
        for (const [key, value] of catalog.entries()) {
            const part = key.decodeText();
            if (!ABOUT_ORDER.includes(part) && !ABOUT_SIGNATURE.includes(part) && (complete || GENERAL.includes(part))) target.catalog.set(key, copier.copy(value));
        }
        const { Info: info } = context.trailerInfo;
        if (info) {
            const { Info: blank } = target.context.trailerInfo;
            if (blank instanceof PDFRef) target.context.delete(blank);
            target.context.trailerInfo.Info = copier.copy(info);
        }

        const seen = new Set<PDFDict>();
        const readBookmarks = (parent: PDFDict | undefined): Bookmark[] => {
            const kept: Bookmark[] = [];
            for (let item = dictOf(parent, 'First'); item && !seen.has(item); item = dictOf(item, 'Next')) {
                seen.add(item);
                const page = follow(item);
                const inside = readBookmarks(item);
                const isHeading = page === undefined && (inside.length > 0 || !item.has(name('First')));
                if (allPages || isHeading || (page && !isLeftOut(page))) kept.push({ item, inside });
                // The title can be text of the page that is left out, so what was under it moves up.
                else kept.push(...inside);
            }
            return kept;
        };
        /** Returns how many lines a viewer shows below `holder` at first. */
        const writeBookmarks = (list: Bookmark[], holder: PDFDict, holderRef: PDFRef, open: boolean): number => {
            if (list.length === 0) return 0;
            const refs = list.map(() => target.context.nextRef());
            let lines = 0;
            list.forEach(({ item, inside }, at) => {
                const copy = target.context.obj({ Parent: holderRef, Prev: refs[at - 1], Next: refs[at + 1] });
                for (const key of ['Title', 'Dest', 'A', 'C', 'F'].map(name)) {
                    const value = item.get(key);
                    if (value) copy.set(key, copier.copy(value));
                }
                const count = item.lookup(name('Count'));
                lines += 1 + writeBookmarks(inside, copy, refs[at], count instanceof PDFNumber && count.asNumber() > 0);
                target.context.assign(refs[at], copy);
            });
            holder.set(name('First'), refs[0]);
            holder.set(name('Last'), refs[refs.length - 1]);
            holder.set(name('Count'), PDFNumber.of(open ? lines : -lines));
            return open ? lines : 0;
        };
        const bookmarks = readBookmarks(dictOf(catalog, 'Outlines'));
        if (bookmarks.length > 0) {
            const outlines = target.context.obj({ Type: 'Outlines' });
            const ref = target.context.register(outlines);
            writeBookmarks(bookmarks, outlines, ref, true);
            target.catalog.set(name('Outlines'), ref);
        }
        clearLists();
        return copied;
    };

    const hasFields = (index: number) => listOf(dictOf(catalog, 'AcroForm'), 'Fields').length > 0 && annotations[index].some(({ item }) => isWidget(item));

    /** Whether these pages, copied in this order, show a form field more than once. */
    const repeatsFields = (indices: number[]): boolean => {
        const before = new Set<PDFRef>();
        return indices.some((index) => {
            const again = before.has(pages[index].ref);
            before.add(pages[index].ref);
            return again && hasFields(index);
        });
    };

    /** Tells the visitor what stops working when these pages are copied without the rest. Empty when nothing does. */
    const lossOf = (indices: number[]): string => [
        ...(indices.some(hasFields) ? ['Its form fields can no longer be filled in.'] : []),
        ...(indices.length > 0 && dictOf(catalog, 'Outlines')?.has(name('First')) ? ['Its bookmarks are left out.'] : []),
    ].join(' ');

    return { copyTo, repeatsFields, lossOf, signed };
};
