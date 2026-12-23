import { cloneOverlays, getOverlayBounds, moveOverlay } from '@/lib/editOverlayUtils';
import { uuid } from '@/lib/utils';
import type { EditOptions } from '@/service/operations/options';
import type { EditImageBytes, EditTool, OverlayObject } from '@/types/editOverlay';

/** A line of the original text that was taken out. */
export interface RemovedLine {
    page: number;
    x: number;
    y: number;
    width: number;
    height: number;
    /** Colour behind it, for the preview only. */
    paper: string;
}

interface Snapshot {
    overlays: OverlayObject[];
    removed: RemovedLine[];
}

export interface EditorState extends Snapshot {
    images: Record<string, EditImageBytes>;
    urls: Record<string, string>;
    tool: EditTool | 'change';
    selectedId: string | null;
    page: number;
    pageSize: { width: number; height: number } | null;
    pages: number;
    past: Snapshot[];
    future: Snapshot[];
    /** When the last step for Undo was kept, so that a drag of a slider is one step. */
    keptAt: number;
}

export const EMPTY_EDITOR: EditorState = {
    overlays: [], removed: [], images: {}, urls: {}, tool: 'select', selectedId: null, page: 0, pageSize: null, pages: 1, past: [], future: [], keptAt: 0,
};

const snapshot = ({ overlays, removed }: EditorState): Snapshot => ({ overlays: cloneOverlays(overlays), removed });

export const keep = (state: EditorState, now = Date.now()): Partial<EditorState> => ({ past: [...state.past.slice(-49), snapshot(state)], future: [], keptAt: now });

/** For sliders and colour pickers: changes that follow each other quickly are one step. */
export const keepOnce = (state: EditorState): Partial<EditorState> => (Date.now() - state.keptAt < 900 ? { keptAt: Date.now() } : keep(state));

export const undo = (state: EditorState): Partial<EditorState> => {
    const last = state.past.at(-1);
    return last ? { ...last, past: state.past.slice(0, -1), future: [...state.future, snapshot(state)], selectedId: null, keptAt: 0 } : {};
};

export const redo = (state: EditorState): Partial<EditorState> => {
    const next = state.future.at(-1);
    return next ? { ...next, future: state.future.slice(0, -1), past: [...state.past, snapshot(state)], selectedId: null, keptAt: 0 } : {};
};

export const add = (state: EditorState, overlays: OverlayObject[], extra: Partial<EditorState> = {}): Partial<EditorState> =>
    ({ ...keep(state), overlays: [...state.overlays, ...overlays], selectedId: overlays.at(-1)?.id ?? null, tool: 'select', ...extra });

export const change = (state: EditorState, id: string, patch: Partial<OverlayObject>): Partial<EditorState> =>
    ({ ...keepOnce(state), overlays: state.overlays.map((overlay) => (overlay.id === id ? { ...overlay, ...patch } as OverlayObject : overlay)) });

export const remove = (state: EditorState, id: string): Partial<EditorState> => ({ ...keep(state), overlays: state.overlays.filter((overlay) => overlay.id !== id), selectedId: null });

export const duplicate = (state: EditorState, id: string): Partial<EditorState> => {
    const source = state.overlays.find((overlay) => overlay.id === id);
    return source ? add(state, [{ ...moveOverlay(source, 12, 12), id: uuid(), pageIndex: state.page }]) : {};
};

/** Puts the same thing in the same place on every page that does not have it yet. */
export const onEveryPage = (state: EditorState, id: string): Partial<EditorState> => {
    const source = state.overlays.find((overlay) => overlay.id === id);
    if (!source) return {};
    const copies = Array.from({ length: state.pages }, (_, pageIndex) => ({ ...source, id: uuid(), pageIndex })).filter(({ pageIndex }) => pageIndex !== source.pageIndex);
    return { ...add(state, copies), selectedId: id };
};

/** Places a picture on the page in view, no larger than a share of the page. */
export const addPicture = (state: EditorState, picture: EditImageBytes & { width: number; height: number; url: string }, share = 0.45): Partial<EditorState> => {
    const size = state.pageSize ?? { width: 595, height: 842 };
    const scale = Math.min((size.width * share) / picture.width, (size.height * share) / picture.height, 1);
    const [width, height] = [picture.width * scale, picture.height * scale];
    const imageId = uuid();
    // Each new picture lands a little lower, so none hides behind another.
    const shift = (state.overlays.filter((overlay) => overlay.pageIndex === state.page).length % 6) * 14;
    return add(state, [{ id: uuid(), kind: 'image', pageIndex: state.page, x: ((size.width - width) / 2) + shift, y: ((size.height - height) / 2) + shift, width, height, rotation: 0, opacity: 1, imageId }], {
        images: { ...state.images, [imageId]: { mime: picture.mime, bytes: picture.bytes } }, urls: { ...state.urls, [imageId]: picture.url },
    });
};

export const nudge = (state: EditorState, id: string, dx: number, dy: number): Partial<EditorState> =>
    ({ ...keepOnce(state), overlays: state.overlays.map((overlay) => (overlay.id === id ? moveOverlay(overlay, dx, dy) : overlay)) });

/** What the operation needs. Empty text and pictures nobody uses stay behind. */
export const toEditOptions = ({ overlays, removed, images }: EditorState): EditOptions => {
    const used = overlays.filter((overlay) => (overlay.kind === 'text' ? overlay.content.trim() !== '' : overlay.kind !== 'ink' || getOverlayBounds(overlay).width > 0));
    const ids = new Set(used.flatMap((overlay) => (overlay.kind === 'image' ? [overlay.imageId] : [])));
    return {
        overlays: used,
        images: Object.fromEntries(Object.entries(images).filter(([id]) => ids.has(id))),
        removed: removed.map(({ page, x, y, width, height }) => ({ page, x, y, width, height })),
    };
};
