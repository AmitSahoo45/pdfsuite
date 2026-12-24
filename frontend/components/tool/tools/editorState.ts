import { cloneOverlays, getOverlayBounds, growPicture, moveOverlay, onPageOf, resizeOverlay, type PageArea } from '@/lib/editOverlayUtils';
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
    /** For the preview only: the colour behind the line, and where the cover over it begins. */
    paper: string;
    coverTop: number;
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
    /** Of all pages. Empty until the file is open. */
    sizes: PageArea[];
    past: Snapshot[];
    future: Snapshot[];
    /** When the last step for Undo was kept, so that a drag of a slider is one step. */
    keptAt: number;
}

export const EMPTY_EDITOR: EditorState = {
    overlays: [], removed: [], images: {}, urls: {}, tool: 'select', selectedId: null, page: 0, sizes: [], past: [], future: [], keptAt: 0,
};

export const pageSize = ({ sizes, page }: EditorState): PageArea => sizes[page] ?? { width: 595, height: 842 };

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

/** For a drag that the browser broke off: all is as it was before, also what Undo and Redo know. */
export const takeBack = ({ selectedId }: EditorState, { overlays, past, future, keptAt }: EditorState): Partial<EditorState> =>
    ({ overlays, past, future, keptAt, selectedId: overlays.some(({ id }) => id === selectedId) ? selectedId : null });

/** What comes next is a step of its own, so a move right after placing can be taken back without losing the item. */
export const add = (state: EditorState, overlays: OverlayObject[], extra: Partial<EditorState> = {}): Partial<EditorState> =>
    ({ ...keep(state), overlays: [...state.overlays, ...overlays], selectedId: overlays.at(-1)?.id ?? null, tool: 'select', keptAt: 0, ...extra });

/** Typing in the box of a text. The first letter keeps a step for Undo, unless the text was placed in the last step, which then takes both back. */
export const write = (state: EditorState, id: string, content: string, first: boolean): Partial<EditorState> => {
    const isOld = state.future.length > 0 || state.past.at(-1)?.overlays.some((overlay) => overlay.id === id);
    return { ...(first && isOld && keep(state)), overlays: state.overlays.map((overlay) => (overlay.id === id && overlay.kind === 'text' ? { ...overlay, content } : overlay)) };
};

export const change = (state: EditorState, id: string, patch: Partial<OverlayObject>): Partial<EditorState> =>
    ({ ...keepOnce(state), overlays: state.overlays.map((overlay) => (overlay.id === id ? { ...overlay, ...patch } as OverlayObject : overlay)) });

export const remove = (state: EditorState, id: string): Partial<EditorState> => ({ ...keep(state), overlays: state.overlays.filter((overlay) => overlay.id !== id), selectedId: null });

export const duplicate = (state: EditorState, id: string): Partial<EditorState> => {
    const source = state.overlays.find((overlay) => overlay.id === id);
    return source ? add(state, [{ ...moveOverlay(source, 12, 12), id: uuid(), pageIndex: state.page }]) : {};
};

/** Equal in all but the id. A place that was worked out for a page of another size and back is a hair off. */
const isSame = (one: unknown, other: unknown): boolean => {
    if (typeof one === 'number' && typeof other === 'number') return Math.abs(one - other) < 0.01;
    if (typeof one !== 'object' || typeof other !== 'object' || !one || !other) return one === other;
    const [first, second] = [one, other] as Record<string, unknown>[];
    return Object.keys({ ...first, ...second }).every((key) => key === 'id' || isSame(first[key], second[key]));
};

/** Puts the same thing in the same place on every page that does not have it yet. */
export const onEveryPage = (state: EditorState, id: string): Partial<EditorState> => {
    const source = state.overlays.find((overlay) => overlay.id === id);
    if (!source) return {};
    const copies = state.sizes
        .map((size, pageIndex): OverlayObject => ({ ...onPageOf(source, state.sizes[source.pageIndex], size), id: uuid(), pageIndex }))
        .filter((copy) => copy.pageIndex !== source.pageIndex && !state.overlays.some((overlay) => overlay.pageIndex === copy.pageIndex && isSame(overlay, copy)));
    return copies.length > 0 ? { ...add(state, copies), selectedId: id } : {};
};

/** Each new item lands a little lower, so none hides behind another. */
export const stagger = ({ overlays, page }: EditorState): number => (overlays.filter((overlay) => overlay.pageIndex === page).length % 6) * 14;

/** Places a picture on the page in view, no larger than a share of the page. */
export const addPicture = (state: EditorState, picture: EditImageBytes & { width: number; height: number; url: string }, { share = 0.45, signature }: { share?: number; signature?: boolean } = {}): Partial<EditorState> => {
    const size = pageSize(state);
    const scale = Math.min((size.width * share) / picture.width, (size.height * share) / picture.height, 1);
    const [width, height] = [picture.width * scale, picture.height * scale];
    const imageId = uuid();
    const shift = stagger(state);
    return add(state, [{ id: uuid(), kind: 'image', pageIndex: state.page, x: ((size.width - width) / 2) + shift, y: ((size.height - height) / 2) + shift, width, height, rotation: 0, opacity: 1, imageId, signature }], {
        images: { ...state.images, [imageId]: { mime: picture.mime, bytes: picture.bytes } }, urls: { ...state.urls, [imageId]: picture.url },
    });
};

export const nudge = (state: EditorState, id: string, dx: number, dy: number): Partial<EditorState> =>
    ({ ...keepOnce(state), overlays: state.overlays.map((overlay) => (overlay.id === id ? moveOverlay(overlay, dx, dy) : overlay)) });

/** For the keyboard: the lower right corner moves, or the end of a line. A picture changes as a whole. */
export const resize = (state: EditorState, id: string, dx: number, dy: number): Partial<EditorState> => ({
    ...keepOnce(state),
    overlays: state.overlays.map((overlay) => (overlay.id !== id ? overlay : overlay.kind === 'image' ? growPicture(overlay, dx + dy) : resizeOverlay(overlay, 'se', dx, dy))),
});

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
