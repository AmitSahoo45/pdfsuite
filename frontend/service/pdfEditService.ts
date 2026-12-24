import {
    LineCapStyle,
    PDFArray,
    PDFHexString,
    PDFNumber,
    PDFOperator,
    PDFOperatorNames,
    beginText,
    degrees,
    endText,
    popGraphicsState,
    pushGraphicsState,
    rgb,
    rotateAndSkewTextRadiansAndTranslate,
    setFillingColor,
    setFontAndSize,
    setGraphicsState,
    setTextRise,
    toRadians,
    type Color,
    type PDFDocument,
    type PDFFont,
    type PDFPage,
    type Rotation,
} from 'pdf-lib';

import { flattenAnnotationsUnder, type PdfBox } from '@/lib/editAnnotationFlatten';
import {
    rotateAround,
    viewportPointToPdfAngle,
    viewportRectToPdfDraw,
    viewportToPdf,
    type Point,
} from '@/lib/editCoords';
import {
    buildShowSegments,
    shapeRun,
    splitScriptRuns,
    type LayoutFont,
    type ShapedRun,
} from '@/lib/editTextShaping';
import { TEXT_LINE_HEIGHT, wrapTextLines } from '@/lib/editTextWrap';
import { buildEditedFilename, hexToRgb } from '@/lib/editOverlayUtils';
import { loadAsset } from '@/lib/engineAssets';
import { fontkit } from '@/lib/fontkit';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { scriptFontPath, scriptsIn } from '@/lib/scriptFonts';
import { savePdf } from '@/lib/savePdf';
import { throwIfAborted } from '@/service/processing';
import type { ToolProcessingProgress } from '@/types/toolProcessing';
import type {
    EditImageBytes,
    OverlayObject,
    PageLayout,
    TextOverlay,
} from '@/types/editOverlay';

const FONT_REGULAR_PATH = '/fonts/NotoSans-Regular.ttf';
const FONT_BOLD_PATH = '/fonts/NotoSans-Bold.ttf';

export interface FlattenEditedPdfOptions {
    sourceBytes: Uint8Array;
    overlays: OverlayObject[];
    images: Record<string, EditImageBytes>;
    pageLayouts: PageLayout[];
    originalFilename: string;
    signal?: AbortSignal;
    onProgress?: (progress: ToolProcessingProgress) => void;
    fonts?: {
        regular: Uint8Array;
        bold: Uint8Array;
    };
    /** The drawing goes behind the page afterwards, so form fields and stamps can stay as they are. */
    behindPage?: boolean;
}

export interface FlattenEditedPdfResult {
    bytes: Uint8Array;
    filename: string;
    sizeBytes: number;
}

let fontCache: { regular: Uint8Array; bold: Uint8Array } | null = null;

interface EditFont {
    /** The font as it is embedded in the PDF. */
    pdf: PDFFont;
    /** The same font file, opened for shaping. */
    layout: LayoutFont;
    /** Fonts for writing systems this one does not have. */
    others: EditFont[];
}

interface EditFonts {
    regular: EditFont;
    bold: EditFont;
}

interface TextRunOptions {
    x: number;
    y: number;
    size: number;
    font: PDFFont;
    color: Color;
    opacity: number;
    rotate: Rotation;
}

interface LineRun {
    text: string;
    /** Width at the overlay's font size. */
    width: number;
    /** Set for runs that are drawn glyph by glyph. */
    shaped: ShapedRun | null;
    font: EditFont;
}

export const loadEditFonts = async (): Promise<{ regular: Uint8Array; bold: Uint8Array }> => {
    if (fontCache)
        return fontCache;

    const [regular, bold] = await Promise.all([loadAsset(FONT_REGULAR_PATH), loadAsset(FONT_BOLD_PATH)]);
    fontCache = { regular, bold };
    return fontCache;
};

const colorFromHex = (hex: string) => {
    const { r, g, b } = hexToRgb(hex);
    return rgb(r, g, b);
};

const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const CJK = /[\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

/** Cuts a line into pieces that one font can draw, in the order they stand on the page. */
const splitByFont = (line: string, font: EditFont): { text: string; font: EditFont }[] => {
    if (font.others.length === 0)
        return [{ text: line, font }];

    const pieces: { text: string; font: EditFont }[] = [];
    const characters = [...line];
    const fontOf = (character: string): EditFont => {
        const code = character.codePointAt(0)!;
        return font.layout.hasGlyphForCodePoint(code) ? font : font.others.find((other) => other.layout.hasGlyphForCodePoint(code)) ?? font;
    };
    characters.forEach((character, index) => {
        const last = pieces[pieces.length - 1];
        // A space between two words of the same script belongs to them.
        const space = /\s/.test(character) && last && last.font !== font && characters[index + 1] && fontOf(characters[index + 1]) === last.font && last.font.layout.hasGlyphForCodePoint(32);
        const own = space ? last.font : fontOf(character);
        if (last?.font === own)
            last.text += character;
        else
            pieces.push({ text: character, font: own });
    });
    const first = characters.find((character) => /\p{L}/u.test(character));
    return first && RIGHT_TO_LEFT.test(first) ? pieces.reverse() : pieces;
};

const layoutLine = (line: string, font: EditFont, size: number): LineRun[] =>
    splitByFont(line, font).flatMap((piece) => {
        const parts = piece.font === font || CJK.test(piece.text) ? splitScriptRuns(piece.text) : [{ text: piece.text, complex: true }];
        return parts.map(({ text, complex }): LineRun => {
            if (!complex)
                return { text, width: piece.font.pdf.widthOfTextAtSize(text, size), shaped: null, font: piece.font };

            const shaped = shapeRun(piece.font.layout, text);
            return { text, width: (shaped.advance * size) / shaped.unitsPerEm, shaped, font: piece.font };
        });
    });

const widthOfRuns = (runs: LineRun[]): number =>
    runs.reduce((total, run) => total + run.width, 0);

/**
 * Measures candidate lines for wrapping. Wrapping measures the line again after every word, and
 * shaping Hindi is slow, so each word is shaped once: a line is as wide as its words plus the
 * single spaces between them.
 */
const createLineMeasure = (font: EditFont, size: number) => {
    const widths = new Map<string, number>();
    const widthOf = (text: string): number => {
        let width = widths.get(text);
        if (width === undefined) {
            width = widthOfRuns(layoutLine(text, font, size));
            widths.set(text, width);
        }
        return width;
    };

    return (line: string): number => {
        const words = line.split(' ');
        let width = (words.length - 1) * widthOf(' ');
        for (const word of words)
            width += widthOf(word);
        return width;
    };
};

/** Draws a shaped run glyph by glyph, at the positions the font's shaping rules ask for. */
const drawShapedRun = (page: PDFPage, text: string, shaped: ShapedRun, options: TextRunOptions) => {
    // Encoding also adds the glyphs to the embedded font. It shapes the text the same way, so
    // there is one 4-digit code per shaped glyph.
    const encoded = options.font.encodeText(text).asString();
    if (encoded.length !== shaped.glyphs.length * 4) {
        page.drawText(text, options);
        return;
    }
    const codes = shaped.glyphs.map((_, index) => encoded.slice(index * 4, (index * 4) + 4));

    const { context } = page.doc;
    const showOperators: PDFOperator[] = [];
    let rise = 0;
    for (const segment of buildShowSegments(codes, shaped)) {
        if (segment.rise !== rise) {
            rise = segment.rise;
            showOperators.push(setTextRise((rise * options.size) / shaped.unitsPerEm));
        }
        const items = PDFArray.withContext(context);
        for (const item of segment.items)
            items.push(typeof item === 'number' ? PDFNumber.of(item) : PDFHexString.of(item));
        showOperators.push(PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [items]));
    }

    // The same wrapper pdf-lib's drawText puts around its text.
    const fontKey = page.node.newFontDictionary(options.font.name, options.font.ref);
    const graphicsState = page.node.newExtGState(
        'GS',
        context.obj({ Type: 'ExtGState', ca: options.opacity })
    );
    page.pushOperators(
        pushGraphicsState(),
        setGraphicsState(graphicsState),
        beginText(),
        setFillingColor(options.color),
        setFontAndSize(fontKey, options.size),
        rotateAndSkewTextRadiansAndTranslate(toRadians(options.rotate), 0, 0, options.x, options.y),
        ...showOperators,
        endText(),
        popGraphicsState(),
    );
};

const fontFor = (fonts: EditFonts | null, overlay: TextOverlay): EditFont => {
    if (!fonts)
        throw new Error('Edit fonts are required to flatten text.');
    return overlay.bold ? fonts.bold : fonts.regular;
};

const wrapTextOverlay = (overlay: TextOverlay, font: EditFont): string[] =>
    wrapTextLines(
        overlay.content || '',
        createLineMeasure(font, overlay.fontSize),
        Math.max(8, overlay.width)
    );

/**
 * The part of the page an overlay paints over, in PDF user space. `textLineCount` is the number
 * of lines a text overlay wraps onto.
 */
const overlayArea = (layout: PageLayout, overlay: OverlayObject, textLineCount: number): PdfBox | null => {
    const toPdfBox = (corners: Point[]): PdfBox => {
        const points = corners.map((corner) => viewportToPdf(layout, corner.x, corner.y));
        const xs = points.map((point) => point.x);
        const ys = points.map((point) => point.y);
        return { left: Math.min(...xs), bottom: Math.min(...ys), right: Math.max(...xs), top: Math.max(...ys) };
    };
    const cornersOf = (left: number, top: number, right: number, bottom: number): Point[] => [
        { x: left, y: top },
        { x: right, y: top },
        { x: left, y: bottom },
        { x: right, y: bottom },
    ];

    if (overlay.kind === 'line' || overlay.kind === 'arrow' || overlay.kind === 'ink') {
        const points = overlay.kind === 'ink'
            ? overlay.points
            : [{ x: overlay.x1, y: overlay.y1 }, { x: overlay.x2, y: overlay.y2 }];
        if (points.length < 2)
            return null;
        // Strokes are as wide as the pen; arrow heads reach back from the tip.
        const reach = (overlay.strokeWidth / 2) + (overlay.kind === 'arrow' ? Math.max(10, overlay.strokeWidth * 4) : 0);
        const xs = points.map((point) => point.x);
        const ys = points.map((point) => point.y);
        return toPdfBox(cornersOf(
            Math.min(...xs) - reach,
            Math.min(...ys) - reach,
            Math.max(...xs) + reach,
            Math.max(...ys) + reach
        ));
    }

    const center = { x: overlay.x + overlay.width / 2, y: overlay.y + overlay.height / 2 };
    let top = overlay.y;
    let bottom = overlay.y + overlay.height;
    let reach = 0;
    if (overlay.kind === 'text') {
        // Text can run past the bottom of its box, and marks above the first line reach a little
        // above its top.
        top -= overlay.fontSize * 0.25;
        bottom = Math.max(
            bottom,
            overlay.y + (overlay.fontSize * 1.5) + ((textLineCount - 1) * overlay.fontSize * TEXT_LINE_HEIGHT)
        );
    } else if (overlay.kind === 'rect' || overlay.kind === 'ellipse') {
        reach = overlay.strokeWidth / 2;
    }

    const corners = cornersOf(overlay.x - reach, top - reach, overlay.x + overlay.width + reach, bottom + reach)
        .map((corner) => rotateAround(corner, center, overlay.rotation));
    return toPdfBox(corners);
};

const drawTextOverlay = (
    page: PDFPage,
    overlay: TextOverlay,
    layout: PageLayout,
    font: EditFont,
    lines: string[]
) => {
    const lineHeight = overlay.fontSize * TEXT_LINE_HEIGHT;
    const center = {
        x: overlay.x + overlay.width / 2,
        y: overlay.y + overlay.height / 2,
    };

    lines.forEach((line, index) => {
        const runs = layoutLine(line, font, overlay.fontSize);
        const lineWidth = widthOfRuns(runs);
        let x = overlay.x;
        if (overlay.align === 'center')
            x = overlay.x + ((overlay.width - lineWidth) / 2);
        else if (overlay.align === 'right')
            x = overlay.x + overlay.width - lineWidth;

        const y = overlay.y + overlay.fontSize + (index * lineHeight);
        const origin = rotateAround({ x, y }, center, overlay.rotation);
        const mapped = viewportPointToPdfAngle(layout, origin, overlay.rotation);
        const baseline = toRadians(degrees(mapped.rotateDeg));

        // Runs follow each other along the baseline.
        let offset = 0;
        for (const run of runs) {
            const options: TextRunOptions = {
                x: mapped.point.x + (Math.cos(baseline) * offset),
                y: mapped.point.y + (Math.sin(baseline) * offset),
                size: overlay.fontSize,
                font: run.font.pdf,
                color: colorFromHex(overlay.color),
                opacity: overlay.opacity,
                rotate: degrees(mapped.rotateDeg),
            };
            if (run.shaped)
                drawShapedRun(page, run.text, run.shaped, options);
            else
                page.drawText(run.text, options);
            offset += run.width;
        }
    });
};

const drawOverlay = async (
    page: PDFPage,
    overlay: OverlayObject,
    layout: PageLayout,
    fonts: EditFonts | null,
    images: Record<string, EditImageBytes>,
    pdfDoc: PDFDocument,
    textLines: string[]
) => {
    if (overlay.kind === 'text') {
        drawTextOverlay(page, overlay, layout, fontFor(fonts, overlay), textLines);
        return;
    }

    if (overlay.kind === 'highlight' || overlay.kind === 'whiteout') {
        const draw = viewportRectToPdfDraw(layout, overlay);
        page.drawRectangle({
            x: draw.x,
            y: draw.y,
            width: draw.width,
            height: draw.height,
            rotate: degrees(draw.rotateDeg),
            color: colorFromHex(overlay.color),
            opacity: overlay.opacity,
            borderWidth: 0,
        });
        return;
    }

    if (overlay.kind === 'rect' || overlay.kind === 'ellipse') {
        const draw = viewportRectToPdfDraw(layout, overlay);
        const fill = overlay.fill ? colorFromHex(overlay.fill) : undefined;
        const border = colorFromHex(overlay.stroke);
        if (overlay.kind === 'rect') {
            page.drawRectangle({
                x: draw.x,
                y: draw.y,
                width: draw.width,
                height: draw.height,
                rotate: degrees(draw.rotateDeg),
                color: fill,
                borderColor: border,
                borderWidth: overlay.strokeWidth,
                opacity: overlay.opacity,
                borderOpacity: overlay.opacity,
            });
            return;
        }

        const center = viewportToPdf(
            layout,
            overlay.x + (overlay.width / 2),
            overlay.y + (overlay.height / 2)
        );
        page.drawEllipse({
            x: center.x,
            y: center.y,
            xScale: Math.max(0.5, draw.width / 2),
            yScale: Math.max(0.5, draw.height / 2),
            rotate: degrees(draw.rotateDeg),
            color: fill,
            borderColor: border,
            borderWidth: overlay.strokeWidth,
            opacity: overlay.opacity,
            borderOpacity: overlay.opacity,
        });
        return;
    }

    if (overlay.kind === 'line' || overlay.kind === 'arrow') {
        const start = viewportToPdf(layout, overlay.x1, overlay.y1);
        const end = viewportToPdf(layout, overlay.x2, overlay.y2);
        page.drawLine({
            start,
            end,
            thickness: overlay.strokeWidth,
            color: colorFromHex(overlay.stroke),
            opacity: overlay.opacity,
            lineCap: LineCapStyle.Round,
        });

        if (overlay.kind === 'arrow') {
            const angle = Math.atan2(overlay.y2 - overlay.y1, overlay.x2 - overlay.x1);
            const head = Math.max(10, overlay.strokeWidth * 4);
            const left = viewportToPdf(
                layout,
                overlay.x2 - (Math.cos(angle - 0.4) * head),
                overlay.y2 - (Math.sin(angle - 0.4) * head)
            );
            const right = viewportToPdf(
                layout,
                overlay.x2 - (Math.cos(angle + 0.4) * head),
                overlay.y2 - (Math.sin(angle + 0.4) * head)
            );
            page.drawLine({
                start: end,
                end: left,
                thickness: overlay.strokeWidth,
                color: colorFromHex(overlay.stroke),
                opacity: overlay.opacity,
                lineCap: LineCapStyle.Round,
            });
            page.drawLine({
                start: end,
                end: right,
                thickness: overlay.strokeWidth,
                color: colorFromHex(overlay.stroke),
                opacity: overlay.opacity,
                lineCap: LineCapStyle.Round,
            });
        }
        return;
    }

    if (overlay.kind === 'ink') {
        if (overlay.points.length < 2)
            return;
        for (let i = 1; i < overlay.points.length; i++) {
            const start = viewportToPdf(layout, overlay.points[i - 1].x, overlay.points[i - 1].y);
            const end = viewportToPdf(layout, overlay.points[i].x, overlay.points[i].y);
            page.drawLine({
                start,
                end,
                thickness: overlay.strokeWidth,
                color: colorFromHex(overlay.stroke),
                opacity: overlay.opacity,
                lineCap: LineCapStyle.Round,
            });
        }
        return;
    }

    if (overlay.kind !== 'image')
        return;

    const image = images[overlay.imageId];
    if (!image)
        return;

    const embedded = image.mime === 'image/png'
        ? await pdfDoc.embedPng(image.bytes)
        : await pdfDoc.embedJpg(image.bytes);
    const draw = viewportRectToPdfDraw(layout, overlay);
    page.drawImage(embedded, {
        x: draw.x,
        y: draw.y,
        width: draw.width,
        height: draw.height,
        rotate: degrees(draw.rotateDeg),
        opacity: overlay.opacity,
    });
};

export const flattenEditedPdf = async ({
    sourceBytes,
    overlays,
    images,
    pageLayouts,
    originalFilename,
    signal,
    onProgress,
    fonts,
    behindPage = false,
}: FlattenEditedPdfOptions): Promise<FlattenEditedPdfResult> => {
    throwIfAborted(signal);

    const copy = new Uint8Array(sourceBytes.byteLength);
    copy.set(sourceBytes);
    const pdfDoc = await loadUnprotectedPdf(copy);
    throwIfAborted(signal);

    const hasText = overlays.some((overlay) => overlay.kind === 'text');
    let embeddedFonts: EditFonts | null = null;
    if (hasText) {
        const fontBytes = fonts ?? await loadEditFonts();
        pdfDoc.registerFontkit(fontkit);
        const open = async (data: Uint8Array, others: EditFont[]): Promise<EditFont> => ({
            pdf: await pdfDoc.embedFont(data, { subset: true }),
            layout: fontkit.create(data),
            others,
        });
        // Noto Sans has Latin, Greek, Cyrillic and Devanagari; the rest needs its own files.
        const others: EditFont[] = [];
        for (const script of scriptsIn(overlays.map((overlay) => (overlay.kind === 'text' ? overlay.content : '')).join('')))
            if (script !== 'devanagari')
                others.push(await open(await loadAsset(scriptFontPath(script)), []));
        embeddedFonts = { regular: await open(fontBytes.regular, others), bold: await open(fontBytes.bold, others) };
    }

    const pages = pdfDoc.getPages();
    const total = Math.max(1, pages.length);
    const byPage = new Map<number, OverlayObject[]>();
    for (const overlay of overlays) {
        const list = byPage.get(overlay.pageIndex) ?? [];
        list.push(overlay);
        byPage.set(overlay.pageIndex, list);
    }

    for (let index = 0; index < pages.length; index++) {
        throwIfAborted(signal);
        const page = pages[index];
        const pageOverlays = byPage.get(index) ?? [];
        const layout = pageLayouts[index];
        if (layout && pageOverlays.length > 0) {
            const textLines = new Map<OverlayObject, string[]>();
            for (const overlay of pageOverlays) {
                if (overlay.kind === 'text')
                    textLines.set(overlay, wrapTextOverlay(overlay, fontFor(embeddedFonts, overlay)));
            }

            // Viewers draw annotations (form fields, stamps, comments) above the page content. The
            // annotations the edits cover become page content first, so the edits stay on top of
            // them, as the editor shows.
            if (!behindPage) {
                const areas = pageOverlays
                    .map((overlay) => overlayArea(layout, overlay, textLines.get(overlay)?.length ?? 1))
                    .filter((area): area is PdfBox => area !== null);
                flattenAnnotationsUnder(pdfDoc, page, areas);
            }

            for (const overlay of pageOverlays) {
                throwIfAborted(signal);
                await drawOverlay(page, overlay, layout, embeddedFonts, images, pdfDoc, textLines.get(overlay) ?? []);
            }
        }

        onProgress?.({
            completed: index + 1,
            total,
            stage: 'flatten',
        });
    }

    const bytes = await savePdf(pdfDoc);
    throwIfAborted(signal);

    return {
        bytes,
        filename: buildEditedFilename(originalFilename),
        sizeBytes: bytes.byteLength,
    };
};
