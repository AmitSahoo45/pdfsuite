import type { Point } from '@/lib/editCoords';
import { uuid } from '@/lib/utils';
import type { EditTool, OverlayObject } from '@/types/editOverlay';
import { HIGHLIGHT_DEFAULT_COLOR, HIGHLIGHT_DEFAULT_OPACITY, WHITEOUT_DEFAULT_COLOR } from '@/types/editOverlay';

/** What a drag from one point to another draws. */
export const createDrawOverlay = (
    tool: EditTool,
    pageIndex: number,
    start: Point,
    end: Point
): OverlayObject | null => {
    const x = Math.min(start.x, end.x);
    const y = Math.min(start.y, end.y);
    const width = Math.abs(end.x - start.x);
    const height = Math.abs(end.y - start.y);

    if (tool === 'line' || tool === 'arrow') {
        return {
            id: uuid(),
            kind: tool,
            pageIndex,
            x1: start.x,
            y1: start.y,
            x2: end.x,
            y2: end.y,
            rotation: 0,
            opacity: 1,
            stroke: '#000000',
            strokeWidth: 2,
        };
    }

    if (tool === 'text') {
        return {
            id: uuid(),
            kind: 'text',
            pageIndex,
            x: start.x,
            y: start.y,
            width: Math.max(160, width),
            height: Math.max(36, height),
            rotation: 0,
            opacity: 1,
            content: 'Text',
            fontSize: 16,
            color: '#000000',
            align: 'left',
            bold: false,
        };
    }

    if (width < 4 && height < 4)
        return null;

    if (tool === 'rect' || tool === 'ellipse') {
        return {
            id: uuid(),
            kind: tool,
            pageIndex,
            x,
            y,
            width: Math.max(8, width),
            height: Math.max(8, height),
            rotation: 0,
            opacity: 1,
            stroke: '#000000',
            fill: null,
            strokeWidth: 2,
        };
    }

    if (tool === 'highlight') {
        return {
            id: uuid(),
            kind: 'highlight',
            pageIndex,
            x,
            y,
            width: Math.max(8, width),
            height: Math.max(8, height),
            rotation: 0,
            opacity: HIGHLIGHT_DEFAULT_OPACITY,
            color: HIGHLIGHT_DEFAULT_COLOR,
        };
    }

    if (tool === 'whiteout') {
        return {
            id: uuid(),
            kind: 'whiteout',
            pageIndex,
            x,
            y,
            width: Math.max(8, width),
            height: Math.max(8, height),
            rotation: 0,
            opacity: 1,
            color: WHITEOUT_DEFAULT_COLOR,
        };
    }

    return null;
};

/** Width and height in points of what is placed without drawing it. */
const READY_SIZES: Partial<Record<EditTool, [number, number]>> = { text: [160, 36], rect: [160, 100], ellipse: [160, 100], line: [160, 0], arrow: [160, 0], highlight: [160, 20], whiteout: [160, 20] };

/** For the keyboard, which cannot drag: the item of a tool in the middle of the page. Null for tools that place nothing by themselves. */
export const overlayInMiddle = (tool: EditTool, pageIndex: number, page: { width: number; height: number }, shift = 0): OverlayObject | null => {
    const ready = READY_SIZES[tool];
    if (!ready) return null;
    const [width, height] = [Math.min(ready[0], page.width * 0.8), Math.min(ready[1], page.height * 0.8)];
    const start = { x: ((page.width - width) / 2) + shift, y: ((page.height - height) / 2) + shift };
    return createDrawOverlay(tool, pageIndex, start, { x: start.x + width, y: start.y + height });
};
