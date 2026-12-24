import { rotateAround, type Point } from '@/lib/editCoords';
import type { EllipseOverlay, ImageOverlay, OverlayObject, RectOverlay } from '@/types/editOverlay';

export interface OverlayBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface PageArea {
    width: number;
    height: number;
}

/** The shortest side an item can be given, in points. */
const LEAST = 8;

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

/** The area an item covers, also when it is turned. */
const coveredArea = (overlay: OverlayObject): OverlayBounds => {
    const { x, y, width, height } = getOverlayBounds(overlay);
    const angle = (overlay.rotation * Math.PI) / 180;
    const [across, up] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
    const [wide, high] = [(width * across) + (height * up), (width * up) + (height * across)];
    return { x: x + ((width - wide) / 2), y: y + ((height - high) / 2), width: wide, height: high };
};

/** The same place on a page of another size: what stands in a corner stands in that corner there, and never beside the page. */
export const onPageOf = (overlay: OverlayObject, from: PageArea, to: PageArea): OverlayObject => {
    if (from.width === to.width && from.height === to.height) return overlay;
    const { x, y, width, height } = coveredArea(overlay);
    const shift = (at: number, size: number, before: number, after: number) => {
        const share = before > size ? Math.min(1, Math.max(0, at / (before - size))) : 0;
        return (share * Math.max(0, after - size)) - at;
    };
    return moveOverlay(overlay, shift(x, width, from.width, to.width), shift(y, height, from.height, to.height));
};

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** The size of a picture in another scale. Only its longer side has to keep the shortest length, because many signatures are flat. */
const scaledSize = ({ width, height }: ImageOverlay, scale: number): PageArea => {
    const used = Math.max(scale, LEAST / Math.max(width, height));
    return { width: width * used, height: height * used };
};

/** Makes the longer side of a picture this much longer, and the other one to match. */
export const growPicture = (picture: ImageOverlay, by: number): ImageOverlay => ({ ...picture, ...scaledSize(picture, 1 + (by / Math.max(picture.width, picture.height))) });

export const resizeOverlay = (
    overlay: OverlayObject,
    handle: ResizeHandle,
    dx: number,
    dy: number
): OverlayObject => {
    if (overlay.kind === 'ink')
        return moveOverlay(overlay, dx, dy);
    // A line has two handles: "nw" is its start and any other its end.
    if (overlay.kind === 'line' || overlay.kind === 'arrow')
        return handle === 'nw'
            ? { ...overlay, x1: overlay.x1 + dx, y1: overlay.y1 + dy }
            : { ...overlay, x2: overlay.x2 + dx, y2: overlay.y2 + dy };

    const wide = overlay.width + (handle.includes('w') ? -dx : handle.includes('e') ? dx : 0);
    const high = overlay.height + (handle.includes('n') ? -dy : handle.includes('s') ? dy : 0);
    // A corner keeps the shape of a picture. Fingers have only the corners, and a signature should not get squeezed.
    const { width, height } = overlay.kind === 'image' && handle.length === 2
        // The size whose corner comes nearest to the pointer. With the average of both sides a flat picture would jump.
        ? scaledSize(overlay, ((wide * overlay.width) + (high * overlay.height)) / ((overlay.width ** 2) + (overlay.height ** 2)))
        : { width: wide === overlay.width ? wide : Math.max(LEAST, wide), height: high === overlay.height ? high : Math.max(LEAST, high) };
    return {
        ...overlay,
        x: handle.includes('w') ? overlay.x + overlay.width - width : overlay.x,
        y: handle.includes('n') ? overlay.y + overlay.height - height : overlay.y,
        width,
        height,
    };
};

/** Where a handle can be grabbed. It reaches further out than in, so the middle of a small item stays free for moving it. */
export const handleArea = ({ x, y, width, height }: OverlayBounds, handle: ResizeHandle, reach: number): OverlayBounds => {
    const along = (start: number, size: number, first: boolean, last: boolean): [number, number] => {
        const inside = Math.min(reach, size / 4);
        const at = first ? start : last ? start + size : start + (size / 2);
        const before = first ? reach : inside;
        return [at - before, before + (last ? reach : inside)];
    };
    const [left, wide] = along(x, width, handle.includes('w'), handle.includes('e'));
    const [top, high] = along(y, height, handle.includes('n'), handle.includes('s'));
    return { x: left, y: top, width: wide, height: high };
};

/** The size of an item with another width. A picture keeps its shape. */
export const withWidth = ({ kind, width: old, height }: ImageOverlay | RectOverlay | EllipseOverlay, width: number): { width: number; height: number } =>
    ({ width, height: kind === 'image' ? (height * width) / old : height });

const NAMES: Record<OverlayObject['kind'], string> = { text: 'Text', image: 'Picture', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', ink: 'Drawing', highlight: 'Highlight', whiteout: 'White-out' };

export const overlayName = (overlay: OverlayObject): string => (overlay.kind === 'image' && overlay.signature ? 'Signature' : NAMES[overlay.kind]);

/** What the arrow keys do together with Alt. A drawing cannot change its size. */
const altKeys = ({ kind }: OverlayObject): string | null => (kind === 'ink' ? null : kind === 'line' || kind === 'arrow' ? 'move its end' : 'change its size');

/** The keys that work on an item, for people who see its settings. */
export const overlayHelp = (overlay: OverlayObject): string => {
    const alt = altKeys(overlay);
    return `Arrow keys move it${alt ? `, with Alt they ${alt}` : ''}.`;
};

/** What an item on the page is, and which keys work on it. */
export const overlayLabel = (overlay: OverlayObject): string => {
    const alt = altKeys(overlay);
    const text = overlay.kind === 'text' ? overlay.content.replace(/\s+/g, ' ').trim() : '';
    const name = `${overlayName(overlay)}${text ? `: ${text.length > 60 ? `${text.slice(0, 60)}...` : text}` : ''}`;
    return `${name}. Enter ${overlay.kind === 'text' ? 'changes it' : 'goes to its settings'}, arrow keys move it, ${alt ? `Alt and arrow keys ${alt}, ` : ''}Delete removes it.`;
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
