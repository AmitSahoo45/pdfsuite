import { rotateAround, type Point } from '@/lib/editCoords';
import type { OverlayObject } from '@/types/editOverlay';

export interface OverlayBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

export const cloneOverlays = (overlays: OverlayObject[]): OverlayObject[] =>
    overlays.map((overlay) => {
        if (overlay.kind === 'ink')
            return { ...overlay, points: overlay.points.map((point) => ({ ...point })) };
        return { ...overlay };
    });

export const getOverlayBounds = (overlay: OverlayObject): OverlayBounds => {
    if (overlay.kind === 'line' || overlay.kind === 'arrow') {
        const x = Math.min(overlay.x1, overlay.x2);
        const y = Math.min(overlay.y1, overlay.y2);
        return {
            x,
            y,
            width: Math.max(8, Math.abs(overlay.x2 - overlay.x1)),
            height: Math.max(8, Math.abs(overlay.y2 - overlay.y1)),
        };
    }

    if (overlay.kind === 'ink') {
        if (overlay.points.length === 0)
            return { x: 0, y: 0, width: 0, height: 0 };

        let minX = overlay.points[0].x;
        let minY = overlay.points[0].y;
        let maxX = overlay.points[0].x;
        let maxY = overlay.points[0].y;
        for (const point of overlay.points) {
            minX = Math.min(minX, point.x);
            minY = Math.min(minY, point.y);
            maxX = Math.max(maxX, point.x);
            maxY = Math.max(maxY, point.y);
        }
        return {
            x: minX,
            y: minY,
            width: Math.max(1, maxX - minX),
            height: Math.max(1, maxY - minY),
        };
    }

    return {
        x: overlay.x,
        y: overlay.y,
        width: overlay.width,
        height: overlay.height,
    };
};

const toLocalPoint = (overlay: OverlayObject, point: Point): Point => {
    const bounds = getOverlayBounds(overlay);
    const center = {
        x: bounds.x + bounds.width / 2,
        y: bounds.y + bounds.height / 2,
    };
    return rotateAround(point, center, -overlay.rotation);
};

const distanceToSegment = (point: Point, a: Point, b: Point): number => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq === 0)
        return Math.hypot(point.x - a.x, point.y - a.y);

    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq));
    return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
};

export const hitTestOverlay = (overlay: OverlayObject, point: Point, padding = 6): boolean => {
    if (overlay.kind === 'line' || overlay.kind === 'arrow') {
        const local = toLocalPoint(overlay, point);
        return distanceToSegment(local, { x: overlay.x1, y: overlay.y1 }, { x: overlay.x2, y: overlay.y2 })
            <= Math.max(padding, overlay.strokeWidth);
    }

    if (overlay.kind === 'ink') {
        const local = toLocalPoint(overlay, point);
        const threshold = Math.max(padding, overlay.strokeWidth);
        for (let i = 1; i < overlay.points.length; i++) {
            if (distanceToSegment(local, overlay.points[i - 1], overlay.points[i]) <= threshold)
                return true;
        }
        return overlay.points.length === 1
            && Math.hypot(local.x - overlay.points[0].x, local.y - overlay.points[0].y) <= threshold;
    }

    const local = toLocalPoint(overlay, point);
    const bounds = getOverlayBounds(overlay);

    if (overlay.kind === 'ellipse') {
        const rx = bounds.width / 2;
        const ry = bounds.height / 2;
        if (rx <= 0 || ry <= 0)
            return false;
        const cx = bounds.x + rx;
        const cy = bounds.y + ry;
        const nx = (local.x - cx) / (rx + padding);
        const ny = (local.y - cy) / (ry + padding);
        return (nx * nx) + (ny * ny) <= 1;
    }

    return local.x >= bounds.x - padding
        && local.x <= bounds.x + bounds.width + padding
        && local.y >= bounds.y - padding
        && local.y <= bounds.y + bounds.height + padding;
};

export const moveOverlay = (overlay: OverlayObject, dx: number, dy: number): OverlayObject => {
    if (overlay.kind === 'line' || overlay.kind === 'arrow') {
        return {
            ...overlay,
            x1: overlay.x1 + dx,
            y1: overlay.y1 + dy,
            x2: overlay.x2 + dx,
            y2: overlay.y2 + dy,
        };
    }

    if (overlay.kind === 'ink') {
        return {
            ...overlay,
            points: overlay.points.map((point) => ({ x: point.x + dx, y: point.y + dy })),
        };
    }

    return {
        ...overlay,
        x: overlay.x + dx,
        y: overlay.y + dy,
    };
};

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const resizeOverlay = (
    overlay: OverlayObject,
    handle: ResizeHandle,
    dx: number,
    dy: number
): OverlayObject => {
    if (overlay.kind === 'line' || overlay.kind === 'arrow' || overlay.kind === 'ink')
        return moveOverlay(overlay, dx, dy);

    let { x, y, width, height } = overlay;

    if (handle.includes('w')) {
        const nextWidth = width - dx;
        if (nextWidth >= 8) {
            x += dx;
            width = nextWidth;
        }
    } else if (handle.includes('e')) {
        width = Math.max(8, width + dx);
    }

    if (handle.includes('n')) {
        const nextHeight = height - dy;
        if (nextHeight >= 8) {
            y += dy;
            height = nextHeight;
        }
    } else if (handle.includes('s')) {
        height = Math.max(8, height + dy);
    }

    return { ...overlay, x, y, width, height };
};

export const hexToRgb = (hex: string): { r: number; g: number; b: number } => {
    const normalized = hex.trim().replace('#', '');
    const full = normalized.length === 3
        ? normalized.split('').map((char) => char + char).join('')
        : normalized.padStart(6, '0').slice(0, 6);
    const value = Number.parseInt(full, 16);
    if (!Number.isFinite(value))
        return { r: 0, g: 0, b: 0 };

    return {
        r: ((value >> 16) & 255) / 255,
        g: ((value >> 8) & 255) / 255,
        b: (value & 255) / 255,
    };
};

export const buildEditedFilename = (originalName: string): string => {
    const base = originalName.replace(/\\/g, '/').split('/').pop() || 'document.pdf';
    const stem = base.replace(/\.pdf$/i, '') || 'document';
    return `${stem}_edited.pdf`;
};
