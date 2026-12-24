import {
    PDFArray,
    PDFDict,
    PDFName,
    PDFNumber,
    PDFRef,
    PDFStream,
    concatTransformationMatrix,
    drawObject,
    popGraphicsState,
    pushGraphicsState,
    type PDFContext,
    type PDFDocument,
    type PDFObject,
    type PDFOperator,
    type PDFPage,
} from 'pdf-lib';

// Viewers draw annotations (form fields, stamps, comments, ...) on top of the page content. Edits
// are flattened into the page content, so an annotation that an edit overlaps would cover the edit,
// although the editor shows the edit on top. Such annotations are painted into the page content
// first, the way viewers draw them, and then removed.

/** An axis-aligned box in PDF user space. */
export interface PdfBox {
    left: number;
    bottom: number;
    right: number;
    top: number;
}

// Annotations that are only a picture on the page once painted. Links, file attachments, media,
// pop-ups and unknown kinds would lose what they do, so they stay annotations.
const PAINTABLE_SUBTYPES = new Set([
    'Widget',
    'Text',
    'FreeText',
    'Line',
    'Square',
    'Circle',
    'Polygon',
    'PolyLine',
    'Highlight',
    'Underline',
    'Squiggly',
    'StrikeOut',
    'Stamp',
    'Caret',
    'Ink',
    'Watermark',
]);

// Annotation flags (ISO 32000-1, 12.5.3).
const FLAG_HIDDEN = 1 << 1;
const FLAG_NO_VIEW = 1 << 5;

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** Makes viewers show an annotation that was hidden. */
export const showAnnotation = (annotation: PDFDict): void => {
    const flags = annotation.lookup(PDFName.of('F'));
    if (flags instanceof PDFNumber)
        annotation.set(PDFName.of('F'), PDFNumber.of(flags.asNumber() & ~(FLAG_HIDDEN | FLAG_NO_VIEW)));
};

interface Appearance {
    ref: PDFRef;
    stream: PDFStream;
    bbox: number[];
    matrix: number[];
}

interface AnnotationEntry {
    /** As listed in the page's /Annots: a reference, or (rarely) the dictionary itself. */
    item: PDFObject;
    dict: PDFDict | null;
    rect: PdfBox | null;
    /** Set when the annotation can be painted into the page. */
    appearance: Appearance | null;
}

const overlaps = (a: PdfBox, b: PdfBox): boolean =>
    a.left < b.right && b.left < a.right && a.bottom < b.top && b.bottom < a.top;

const readNumbers = (context: PDFContext, value: PDFObject | undefined, count: number): number[] | null => {
    const array = context.lookup(value);
    if (!(array instanceof PDFArray) || array.size() !== count)
        return null;

    const numbers: number[] = [];
    for (let index = 0; index < count; index++) {
        const item = context.lookup(array.get(index));
        if (!(item instanceof PDFNumber) || !Number.isFinite(item.asNumber()))
            return null;
        numbers.push(item.asNumber());
    }
    return numbers;
};

const readBox = (context: PDFContext, value: PDFObject | undefined): PdfBox | null => {
    const numbers = readNumbers(context, value, 4);
    if (!numbers)
        return null;
    const [x1, y1, x2, y2] = numbers;
    return {
        left: Math.min(x1, x2),
        bottom: Math.min(y1, y2),
        right: Math.max(x1, x2),
        top: Math.max(y1, y2),
    };
};

/** The appearance a viewer shows for an annotation: /AP /N, or its entry for the current /AS state. */
const readAppearance = (context: PDFContext, annotation: PDFDict): Appearance | null => {
    const appearances = context.lookup(annotation.get(PDFName.of('AP')));
    if (!(appearances instanceof PDFDict))
        return null;

    let normal = appearances.get(PDFName.of('N'));
    const states = context.lookup(normal);
    if (states instanceof PDFDict) {
        const state = annotation.get(PDFName.of('AS'));
        normal = state instanceof PDFName ? states.get(state) : undefined;
    }

    if (!(normal instanceof PDFRef))
        return null;
    const stream = context.lookup(normal);
    if (!(stream instanceof PDFStream))
        return null;
    const bbox = readNumbers(context, stream.dict.get(PDFName.of('BBox')), 4);
    if (!bbox)
        return null;

    return {
        ref: normal,
        stream,
        bbox,
        matrix: readNumbers(context, stream.dict.get(PDFName.of('Matrix')), 6) ?? IDENTITY,
    };
};

const readEntry = (context: PDFContext, item: PDFObject, withLayers = false): AnnotationEntry => {
    const dict = context.lookup(item);
    if (!(dict instanceof PDFDict))
        return { item, dict: null, rect: null, appearance: null };

    const rect = readBox(context, dict.get(PDFName.of('Rect')));
    const subtype = dict.get(PDFName.of('Subtype'));
    const flags = context.lookup(dict.get(PDFName.of('F')));
    const flagBits = flags instanceof PDFNumber ? flags.asNumber() : 0;
    const paintable = rect !== null
        && subtype instanceof PDFName
        && PAINTABLE_SUBTYPES.has(subtype.decodeText())
        && (flagBits & (FLAG_HIDDEN | FLAG_NO_VIEW)) === 0
        // Whether a layer is visible is up to the viewer: leave such annotations to it.
        && (withLayers || dict.get(PDFName.of('OC')) === undefined);

    return {
        item,
        dict,
        rect,
        appearance: paintable ? readAppearance(context, dict) : null,
    };
};

/**
 * Where viewers put an appearance (ISO 32000-1, 12.5.5): its bounding box, transformed by its
 * matrix, is fitted onto the annotation's rectangle. Returns the matrix to paint the appearance
 * with; painting it applies the appearance's own matrix on top.
 */
export const appearancePlacement = (rect: PdfBox, bbox: number[], matrix: number[]): number[] => {
    const [a, b, c, d, e, f] = matrix;
    const corners = [
        [bbox[0], bbox[1]],
        [bbox[0], bbox[3]],
        [bbox[2], bbox[1]],
        [bbox[2], bbox[3]],
    ];
    const xs = corners.map(([x, y]) => (a * x) + (c * y) + e);
    const ys = corners.map(([x, y]) => (b * x) + (d * y) + f);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    // Same fallback as pdf.js, which draws the editor's preview.
    if (minX === maxX || minY === maxY)
        return [1, 0, 0, 1, rect.left, rect.bottom];

    const scaleX = (rect.right - rect.left) / (maxX - minX);
    const scaleY = (rect.top - rect.bottom) / (maxY - minY);
    return [scaleX, 0, 0, scaleY, rect.left - (minX * scaleX), rect.bottom - (minY * scaleY)];
};

// Fields nest only a few levels deep; the limit guards against loops in damaged files.
const MAX_FIELD_DEPTH = 32;

/** The field type (/FT), which a field can inherit from its parents. */
const fieldType = (context: PDFContext, field: PDFDict): PDFObject | undefined => {
    let node: PDFDict | undefined = field;
    for (let depth = 0; node && depth < MAX_FIELD_DEPTH; depth++) {
        const type = node.get(PDFName.of('FT'));
        if (type)
            return type;
        const parent: PDFObject | undefined = context.lookup(node.get(PDFName.of('Parent')));
        node = parent instanceof PDFDict ? parent : undefined;
    }
    return undefined;
};

/** Removes `ref` from a field's kids, with the export value a button field keeps for it. */
const removeKid = (context: PDFContext, field: PDFDict, kids: PDFArray, ref: PDFRef): void => {
    for (let index = kids.indexOf(ref); index !== undefined; index = kids.indexOf(ref)) {
        // Check boxes and radio buttons list one export value per kid, in the same order.
        const options = context.lookup(field.get(PDFName.of('Opt')));
        if (options instanceof PDFArray && options.size() === kids.size() && fieldType(context, field) === PDFName.of('Btn'))
            options.remove(index);
        kids.remove(index);
    }
};

/** Takes a widget out of the form, and with it every field that is left without widgets. */
const removeWidgetFromForm = (doc: PDFDocument, widgetRef: PDFRef, widget: PDFDict): void => {
    const { context } = doc;
    const acroForm = context.lookup(doc.catalog.get(PDFName.of('AcroForm')));
    // An XFA form lists the same fields again, and viewers that read it would bring the field
    // back. pdf-lib drops XFA whenever it edits a form; do the same.
    if (acroForm instanceof PDFDict)
        acroForm.delete(PDFName.of('XFA'));

    let ref = widgetRef;
    let node = widget;

    for (let depth = 0; depth < MAX_FIELD_DEPTH; depth++) {
        const parentRef = node.get(PDFName.of('Parent'));
        const parent = context.lookup(parentRef);
        if (!(parent instanceof PDFDict)) {
            const fields = acroForm instanceof PDFDict ? context.lookup(acroForm.get(PDFName.of('Fields'))) : undefined;
            if (fields instanceof PDFArray) {
                for (let index = fields.indexOf(ref); index !== undefined; index = fields.indexOf(ref))
                    fields.remove(index);
            }
            return;
        }

        const kids = context.lookup(parent.get(PDFName.of('Kids')));
        if (!(kids instanceof PDFArray))
            return;
        removeKid(context, parent, kids, ref);
        if (kids.size() > 0 || !(parentRef instanceof PDFRef))
            return;
        ref = parentRef;
        node = parent;
    }
};

/** Makes an appearance stream usable as a form XObject of the page, and returns the one to draw. */
const prepareForm = (doc: PDFDocument, annotation: PDFDict, appearance: Appearance): PDFRef => {
    const { context } = doc;
    // On its layer, the drawing shows when the annotation did. Others can share the drawing without the layer.
    const layer = annotation.get(PDFName.of('OC'));
    const stream = layer ? appearance.stream.clone(context) : appearance.stream;
    const ref = layer ? context.register(stream) : appearance.ref;
    if (layer)
        stream.dict.set(PDFName.of('OC'), layer);
    stream.dict.set(PDFName.of('Type'), PDFName.of('XObject'));
    stream.dict.set(PDFName.of('Subtype'), PDFName.of('Form'));

    // Field appearances often use the form's fonts without listing them. Viewers look them up in
    // the form; painted from the page, the appearance needs them in its own resources.
    if (annotation.get(PDFName.of('Subtype')) !== PDFName.of('Widget') || stream.dict.has(PDFName.of('Resources')))
        return ref;
    const acroForm = context.lookup(doc.catalog.get(PDFName.of('AcroForm')));
    const resources = acroForm instanceof PDFDict ? acroForm.get(PDFName.of('DR')) : undefined;
    if (resources)
        stream.dict.set(PDFName.of('Resources'), resources);
    return ref;
};

/**
 * Paints the chosen annotations into the page content, the lowest first, and removes them. One
 * without an appearance, or a hidden one, is only removed.
 */
const paintAndRemove = (doc: PDFDocument, page: PDFPage, annots: PDFArray, entries: AnnotationEntry[], chosen: boolean[]): void => {
    const operators: PDFOperator[] = [];
    const removed = new Set<PDFObject>();
    entries.forEach(({ item, dict, rect, appearance }, index) => {
        if (!chosen[index] || !dict)
            return;

        if (rect && appearance) {
            const name = page.node.newXObject('Annot', prepareForm(doc, dict, appearance));
            const [a, b, c, d, e, f] = appearancePlacement(rect, appearance.bbox, appearance.matrix);
            operators.push(
                pushGraphicsState(),
                concatTransformationMatrix(a, b, c, d, e, f),
                drawObject(name),
                popGraphicsState(),
            );
        }

        removed.add(item);
        const popup = dict.get(PDFName.of('Popup'));
        if (popup)
            removed.add(popup);
        if (item instanceof PDFRef && dict.get(PDFName.of('Subtype')) === PDFName.of('Widget'))
            removeWidgetFromForm(doc, item, dict);
    });
    if (operators.length > 0)
        page.pushOperators(...operators);

    // Pop-ups that point back at a removed annotation go with it.
    entries.forEach(({ item, dict }) => {
        const parent = dict?.get(PDFName.of('Parent'));
        if (parent && dict?.get(PDFName.of('Subtype')) === PDFName.of('Popup') && removed.has(parent))
            removed.add(item);
    });
    for (let index = annots.size() - 1; index >= 0; index--) {
        if (removed.has(annots.get(index)))
            annots.remove(index);
    }
};

/** Turns every form field of a page into page content. Fields that viewers do not show are not drawn. */
export const flattenFields = (doc: PDFDocument, page: PDFPage): void => {
    const annots = doc.context.lookup(page.node.get(PDFName.of('Annots')));
    if (!(annots instanceof PDFArray))
        return;
    const entries = annots.asArray().map((item) => readEntry(doc.context, item, true));
    paintAndRemove(doc, page, annots, entries, entries.map(({ dict }) => dict?.get(PDFName.of('Subtype')) === PDFName.of('Widget')));
};

/**
 * Paints the annotations of a page that any of `areas` overlaps into the page content, and
 * removes them. Call it before drawing the edits, so that the edits are painted on top.
 *
 * An annotation underneath a painted one (earlier in /Annots) that overlaps it is painted too:
 * left an annotation, it would end up on top. Annotations without an appearance, hidden ones,
 * links, attachments, media and pop-ups are left as they are.
 */
export const flattenAnnotationsUnder = (doc: PDFDocument, page: PDFPage, areas: PdfBox[]): void => {
    const { context } = doc;
    const annots = context.lookup(page.node.get(PDFName.of('Annots')));
    if (!(annots instanceof PDFArray) || areas.length === 0)
        return;

    const entries = annots.asArray().map((item) => readEntry(context, item));
    const chosen = entries.map(({ rect, appearance }) =>
        rect !== null && appearance !== null && areas.some((area) => overlaps(area, rect)));
    for (let upper = entries.length - 1; upper >= 0; upper--) {
        const upperRect = entries[upper].rect;
        if (!chosen[upper] || !upperRect)
            continue;
        for (let lower = 0; lower < upper; lower++) {
            const { rect, appearance } = entries[lower];
            if (!chosen[lower] && rect && appearance && overlaps(rect, upperRect))
                chosen[lower] = true;
        }
    }
    if (chosen.includes(true))
        paintAndRemove(doc, page, annots, entries, chosen);
};
