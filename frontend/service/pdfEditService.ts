import * as fontkitModule from '@pdf-lib/fontkit';
import { PDFDocument, rgb, degrees, LineCapStyle, type PDFFont, type PDFPage } from 'pdf-lib';

import { rotateAround, viewportPointToPdfAngle, viewportRectToPdfDraw, viewportToPdf } from '@/lib/editCoords';
import { TEXT_LINE_HEIGHT, wrapTextLines } from '@/lib/editTextWrap';
import { buildEditedFilename, hexToRgb } from '@/lib/editOverlayUtils';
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
}

export interface FlattenEditedPdfResult {
    bytes: Uint8Array;
    filename: string;
    sizeBytes: number;
}

let fontCache: { regular: Uint8Array; bold: Uint8Array } | null = null;

type FontkitInstance = Parameters<PDFDocument['registerFontkit']>[0];

const resolveFontkit = (): FontkitInstance => {
    const mod = fontkitModule as unknown as {
        default?: FontkitInstance;
        create?: unknown;
    };
    if (mod.default && typeof mod.default.create === 'function')
        return mod.default;
    return fontkitModule as unknown as FontkitInstance;
};

const toUint8Array = (data: Uint8Array | ArrayBuffer): Uint8Array =>
    data instanceof Uint8Array ? data : new Uint8Array(data);

export const loadEditFonts = async (): Promise<{ regular: Uint8Array; bold: Uint8Array }> => {
    if (fontCache)
        return fontCache;

    const [regularRes, boldRes] = await Promise.all([
        fetch(FONT_REGULAR_PATH),
        fetch(FONT_BOLD_PATH),
    ]);
    if (!regularRes.ok || !boldRes.ok)
        throw new Error('Noto Sans font files are missing. Add them under public/fonts.');

    const regular = toUint8Array(await regularRes.arrayBuffer());
    const bold = toUint8Array(await boldRes.arrayBuffer());
    fontCache = { regular, bold };
    return fontCache;
};

const colorFromHex = (hex: string) => {
    const { r, g, b } = hexToRgb(hex);
    return rgb(r, g, b);
};

const drawTextOverlay = (
    page: PDFPage,
    overlay: TextOverlay,
    layout: PageLayout,
    font: PDFFont
) => {
    const lines = wrapTextLines(
        overlay.content || '',
        (value) => font.widthOfTextAtSize(value, overlay.fontSize),
        Math.max(8, overlay.width)
    );
    const lineHeight = overlay.fontSize * TEXT_LINE_HEIGHT;
    const center = {
        x: overlay.x + overlay.width / 2,
        y: overlay.y + overlay.height / 2,
    };

    lines.forEach((line, index) => {
        const lineWidth = font.widthOfTextAtSize(line, overlay.fontSize);
        let x = overlay.x;
        if (overlay.align === 'center')
            x = overlay.x + ((overlay.width - lineWidth) / 2);
        else if (overlay.align === 'right')
            x = overlay.x + overlay.width - lineWidth;

        const y = overlay.y + overlay.fontSize + (index * lineHeight);
        const origin = rotateAround({ x, y }, center, overlay.rotation);
        const mapped = viewportPointToPdfAngle(layout, origin, overlay.rotation);
        page.drawText(line, {
            x: mapped.point.x,
            y: mapped.point.y,
            size: overlay.fontSize,
            font,
            color: colorFromHex(overlay.color),
            opacity: overlay.opacity,
            rotate: degrees(mapped.rotateDeg),
        });
    });
};

const drawOverlay = async (
    page: PDFPage,
    overlay: OverlayObject,
    layout: PageLayout,
    fonts: { regular: PDFFont; bold: PDFFont } | null,
    images: Record<string, EditImageBytes>,
    pdfDoc: PDFDocument
) => {
    if (overlay.kind === 'text') {
        if (!fonts)
            throw new Error('Edit fonts are required to flatten text.');
        drawTextOverlay(page, overlay, layout, overlay.bold ? fonts.bold : fonts.regular);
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
}: FlattenEditedPdfOptions): Promise<FlattenEditedPdfResult> => {
    throwIfAborted(signal);

    const copy = new Uint8Array(sourceBytes.byteLength);
    copy.set(sourceBytes);
    const pdfDoc = await PDFDocument.load(copy, { ignoreEncryption: true });
    throwIfAborted(signal);

    const hasText = overlays.some((overlay) => overlay.kind === 'text');
    let embeddedFonts: { regular: PDFFont; bold: PDFFont } | null = null;
    if (hasText) {
        const fontBytes = fonts ?? await loadEditFonts();
        pdfDoc.registerFontkit(resolveFontkit());
        embeddedFonts = {
            regular: await pdfDoc.embedFont(fontBytes.regular, { subset: true }),
            bold: await pdfDoc.embedFont(fontBytes.bold, { subset: true }),
        };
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
        const pageOverlays = byPage.get(index) ?? [];
        const layout = pageLayouts[index];
        if (layout && pageOverlays.length > 0) {
            for (const overlay of pageOverlays) {
                throwIfAborted(signal);
                await drawOverlay(pages[index], overlay, layout, embeddedFonts, images, pdfDoc);
            }
        }

        onProgress?.({
            completed: index + 1,
            total,
            stage: 'flatten',
        });
    }

    const bytes = await pdfDoc.save();
    throwIfAborted(signal);

    return {
        bytes,
        filename: buildEditedFilename(originalFilename),
        sizeBytes: bytes.byteLength,
    };
};
