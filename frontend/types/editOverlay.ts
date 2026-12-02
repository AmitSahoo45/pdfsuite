export type EditTool =
    | 'select'
    | 'text'
    | 'image'
    | 'rect'
    | 'ellipse'
    | 'line'
    | 'arrow'
    | 'ink'
    | 'highlight'
    | 'whiteout';

export type TextAlign = 'left' | 'center' | 'right';

export interface OverlayBase {
    id: string;
    pageIndex: number;
    rotation: number;
    opacity: number;
}

export interface TextOverlay extends OverlayBase {
    kind: 'text';
    x: number;
    y: number;
    width: number;
    height: number;
    content: string;
    fontSize: number;
    color: string;
    align: TextAlign;
    bold: boolean;
}

export interface ImageOverlay extends OverlayBase {
    kind: 'image';
    x: number;
    y: number;
    width: number;
    height: number;
    imageId: string;
}

export interface RectOverlay extends OverlayBase {
    kind: 'rect';
    x: number;
    y: number;
    width: number;
    height: number;
    stroke: string;
    fill: string | null;
    strokeWidth: number;
}

export interface EllipseOverlay extends OverlayBase {
    kind: 'ellipse';
    x: number;
    y: number;
    width: number;
    height: number;
    stroke: string;
    fill: string | null;
    strokeWidth: number;
}

export interface LineOverlay extends OverlayBase {
    kind: 'line';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    stroke: string;
    strokeWidth: number;
}

export interface ArrowOverlay extends OverlayBase {
    kind: 'arrow';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    stroke: string;
    strokeWidth: number;
}

export interface InkOverlay extends OverlayBase {
    kind: 'ink';
    points: Array<{ x: number; y: number }>;
    stroke: string;
    strokeWidth: number;
}

export interface HighlightOverlay extends OverlayBase {
    kind: 'highlight';
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
}

export interface WhiteoutOverlay extends OverlayBase {
    kind: 'whiteout';
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
}

export type OverlayObject =
    | TextOverlay
    | ImageOverlay
    | RectOverlay
    | EllipseOverlay
    | LineOverlay
    | ArrowOverlay
    | InkOverlay
    | HighlightOverlay
    | WhiteoutOverlay;

export type AffineTransform = [number, number, number, number, number, number];

export interface PageLayout {
    pageIndex: number;
    width: number;
    height: number;
    rotation: number;
    viewBox: [number, number, number, number];
    userUnit: number;
}

export interface EditImageBytes {
    mime: 'image/png' | 'image/jpeg';
    bytes: Uint8Array;
}

export const EDIT_MAX_FILES = 1;
export const EDIT_MAX_FILE_SIZE_MB = 25;
export const EDIT_PAGE_MEMORY_WARNING = 80;
export const EDIT_MAX_IMAGE_EDGE = 4096;
export const EDIT_UNDO_CAP = 50;
export const HIGHLIGHT_DEFAULT_COLOR = '#FDE047';
export const HIGHLIGHT_DEFAULT_OPACITY = 0.4;
export const WHITEOUT_DEFAULT_COLOR = '#FFFFFF';
