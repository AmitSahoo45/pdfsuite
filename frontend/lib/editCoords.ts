import type { AffineTransform, PageLayout } from '@/types/editOverlay';

export interface Point {
    x: number;
    y: number;
}

export interface ViewportRect {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
}

export interface PdfDrawRect {
    x: number;
    y: number;
    width: number;
    height: number;
    rotateDeg: number;
}

const applyTransform = (point: Point, m: AffineTransform): Point => ({
    x: m[0] * point.x + m[2] * point.y + m[4],
    y: m[1] * point.x + m[3] * point.y + m[5],
});

const applyInverseTransform = (point: Point, m: AffineTransform): Point => {
    const det = m[0] * m[3] - m[1] * m[2];
    if (det === 0)
        throw new Error('Viewport transform is not invertible.');

    return {
        x: (point.x * m[3] - point.y * m[2] + m[2] * m[5] - m[4] * m[3]) / det,
        y: (-point.x * m[1] + point.y * m[0] + m[4] * m[1] - m[5] * m[0]) / det,
    };
};

const normalizeRotation = (rotation: number): 0 | 90 | 180 | 270 => {
    let value = rotation % 360;
    if (value < 0)
        value += 360;
    if (value !== 0 && value !== 90 && value !== 180 && value !== 270)
        throw new Error('PageViewport: Invalid rotation, must be a multiple of 90 degrees.');
    return value;
};

export const createViewportTransform = (
    layout: Pick<PageLayout, 'viewBox' | 'rotation' | 'userUnit'> & { scale?: number }
): { width: number; height: number; transform: AffineTransform } => {
    const viewBox = layout.viewBox;
    const userUnit = layout.userUnit || 1;
    const scale = (layout.scale ?? 1) * userUnit;
    const rotation = normalizeRotation(layout.rotation);
    const centerX = (viewBox[2] + viewBox[0]) / 2;
    const centerY = (viewBox[3] + viewBox[1]) / 2;

    let rotateA: number;
    let rotateB: number;
    let rotateC: number;
    let rotateD: number;

    switch (rotation) {
        case 180:
            rotateA = -1;
            rotateB = 0;
            rotateC = 0;
            rotateD = 1;
            break;
        case 90:
            rotateA = 0;
            rotateB = 1;
            rotateC = 1;
            rotateD = 0;
            break;
        case 270:
            rotateA = 0;
            rotateB = -1;
            rotateC = -1;
            rotateD = 0;
            break;
        default:
            rotateA = 1;
            rotateB = 0;
            rotateC = 0;
            rotateD = -1;
            break;
    }

    let offsetCanvasX: number;
    let offsetCanvasY: number;
    let width: number;
    let height: number;

    if (rotateA === 0) {
        offsetCanvasX = Math.abs(centerY - viewBox[1]) * scale;
        offsetCanvasY = Math.abs(centerX - viewBox[0]) * scale;
        width = (viewBox[3] - viewBox[1]) * scale;
        height = (viewBox[2] - viewBox[0]) * scale;
    } else {
        offsetCanvasX = Math.abs(centerX - viewBox[0]) * scale;
        offsetCanvasY = Math.abs(centerY - viewBox[1]) * scale;
        width = (viewBox[2] - viewBox[0]) * scale;
        height = (viewBox[3] - viewBox[1]) * scale;
    }

    const transform: AffineTransform = [
        rotateA * scale,
        rotateB * scale,
        rotateC * scale,
        rotateD * scale,
        offsetCanvasX - rotateA * scale * centerX - rotateC * scale * centerY,
        offsetCanvasY - rotateB * scale * centerX - rotateD * scale * centerY,
    ];

    return { width, height, transform };
};

export const pdfToViewport = (layout: PageLayout, x: number, y: number): Point => {
    const { transform } = createViewportTransform(layout);
    return applyTransform({ x, y }, transform);
};

export const viewportToPdf = (layout: PageLayout, x: number, y: number): Point => {
    const { transform } = createViewportTransform(layout);
    return applyInverseTransform({ x, y }, transform);
};

export const rotateAround = (point: Point, center: Point, degreesValue: number): Point => {
    if (!degreesValue)
        return point;
    const rad = (degreesValue * Math.PI) / 180;
    const dx = point.x - center.x;
    const dy = point.y - center.y;
    return {
        x: center.x + dx * Math.cos(rad) - dy * Math.sin(rad),
        y: center.y + dx * Math.sin(rad) + dy * Math.cos(rad),
    };
};

export const viewportRectToPdfDraw = (layout: PageLayout, box: ViewportRect): PdfDrawRect => {
    const rotation = box.rotation ?? 0;
    const center = {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
    };
    const bl = rotateAround({ x: box.x, y: box.y + box.height }, center, rotation);
    const br = rotateAround({ x: box.x + box.width, y: box.y + box.height }, center, rotation);
    const tl = rotateAround({ x: box.x, y: box.y }, center, rotation);

    const pdfBL = viewportToPdf(layout, bl.x, bl.y);
    const pdfBR = viewportToPdf(layout, br.x, br.y);
    const pdfTL = viewportToPdf(layout, tl.x, tl.y);

    return {
        x: pdfBL.x,
        y: pdfBL.y,
        width: Math.hypot(pdfBR.x - pdfBL.x, pdfBR.y - pdfBL.y),
        height: Math.hypot(pdfTL.x - pdfBL.x, pdfTL.y - pdfBL.y),
        rotateDeg: Math.atan2(pdfBR.y - pdfBL.y, pdfBR.x - pdfBL.x) * (180 / Math.PI),
    };
};

export const viewportPointToPdfAngle = (
    layout: PageLayout,
    origin: Point,
    rotation = 0
): { point: Point; rotateDeg: number } => {
    const rad = (rotation * Math.PI) / 180;
    const visualRight = {
        x: origin.x + Math.cos(rad) * 10,
        y: origin.y + Math.sin(rad) * 10,
    };
    const point = viewportToPdf(layout, origin.x, origin.y);
    const right = viewportToPdf(layout, visualRight.x, visualRight.y);
    return {
        point,
        rotateDeg: Math.atan2(right.y - point.y, right.x - point.x) * (180 / Math.PI),
    };
};
