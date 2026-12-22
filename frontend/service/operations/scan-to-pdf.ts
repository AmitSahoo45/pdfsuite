import { PDFDocument, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from 'pdf-lib';

import { createCanvas, decodeImage, encodeCanvas, get2d, prepareCanvas, releaseCanvas } from '@/lib/canvas';
import { FULL_FRAME, clean, findCorners, packBits, straighten, type Corners, type Pixels, type ScanFilter } from '@/lib/scan';
import { prepareImageFileForPdf } from '@/lib/imagePrepare';
import { throwIfAborted } from '@/service/processing';
import type { Operation, OperationFile } from '@/types/operation';

import { baseNameOf, messageOf, readBytes } from './shared';

export interface ScanOptions {
    /** Corners set by hand, by file index. Others are found automatically. */
    corners: Record<number, Corners>;
    filter: ScanFilter;
    pageSize: 'a4' | 'letter' | 'fit';
    filename: string;
}

export const DEFAULT_SCAN_OPTIONS: ScanOptions = { corners: {}, filter: 'color', pageSize: 'a4', filename: 'scan' };

const SIZES = { a4: [595.28, 841.89], letter: [612, 792] } as const;

const pixelsOf = async (bytes: Uint8Array, type: string, maxEdge: number, rotation = 0): Promise<Pixels> => {
    await prepareCanvas();
    const image = await decodeImage(bytes, type);
    const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
    const turned = rotation % 180 !== 0;
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = createCanvas(turned ? height : width, turned ? width : height);
    const pen = get2d(canvas, { willReadFrequently: true });
    pen.translate(canvas.width / 2, canvas.height / 2);
    pen.rotate((rotation * Math.PI) / 180);
    pen.drawImage(image.source, -width / 2, -height / 2, width, height);
    image.close();
    const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
    const result = { data, width: canvas.width, height: canvas.height };
    releaseCanvas(canvas);
    return result;
};

/** Finds the paper in one photo. Used by the corner editor as well. */
export const detectCorners = async (blob: Blob, rotation = 0): Promise<Corners> =>
    findCorners(await pixelsOf(new Uint8Array(await blob.arrayBuffer()), blob.type, 400, rotation)) ?? FULL_FRAME;

const readPhoto = async (file: OperationFile): Promise<Pixels> => {
    const bytes = await readBytes(file);
    const type = file.blob.type || 'image/jpeg';
    try {
        return await pixelsOf(bytes, type, 4000, file.rotation);
    } catch {
        // HEIC and TIFF need a decoder first.
        const prepared = await prepareImageFileForPdf(new File([bytes as BlobPart], file.name, { type: file.blob.type }));
        for await (const page of prepared.pages) return pixelsOf(page.bytes, `image/${page.format}`, 4000, file.rotation);
        throw new Error('This photo could not be read.');
    }
};

export const run: Operation<ScanOptions> = async (files, options, { signal, onProgress }) => {
    const doc = await PDFDocument.create();
    const warnings: string[] = [];
    let failure: unknown = null;
    for (let index = 0; index < files.length; index += 1) {
        throwIfAborted(signal);
        onProgress({ label: `Cleaning page ${index + 1} of ${files.length}`, fraction: index / files.length });
        try {
            const photo = await readPhoto(files[index]);
            const corners = options.corners[index] ?? await (async () => {
                const small = await pixelsOf(await readBytes(files[index]), files[index].blob.type || 'image/jpeg', 400, files[index].rotation).catch(() => null);
                return (small && findCorners(small)) ?? FULL_FRAME;
            })();
            const page = clean(straighten(photo, corners), options.filter);
            const sideways = page.width > page.height;
            const [short, long] = options.pageSize === 'fit' ? [595.28, (595.28 * Math.max(page.width, page.height)) / Math.min(page.width, page.height)] : SIZES[options.pageSize];
            const size: [number, number] = sideways ? [long, short] : [short, long];
            const sheet = doc.addPage(size);
            const scale = Math.min(size[0] / page.width, size[1] / page.height);
            // A page that is nearly the size of the paper fills it, so no thin border is left.
            const close = Math.abs((page.width / page.height) - (size[0] / size[1])) < 0.06;
            const width = close ? size[0] : page.width * scale;
            const height = close ? size[1] : page.height * scale;
            const place = { x: (size[0] - width) / 2, y: (size[1] - height) / 2, width, height };
            if (options.filter === 'bw') {
                const image = doc.context.register(doc.context.flateStream(packBits(page), { Type: 'XObject', Subtype: 'Image', Width: page.width, Height: page.height, ColorSpace: 'DeviceGray', BitsPerComponent: 1 }));
                const key = sheet.node.newXObject('Scan', image);
                sheet.pushOperators(pushGraphicsState(), concatTransformationMatrix(place.width, 0, 0, place.height, place.x, place.y), drawObject(key), popGraphicsState());
            } else {
                const canvas = createCanvas(page.width, page.height);
                const pen = get2d(canvas);
                const target = pen.createImageData(page.width, page.height);
                target.data.set(page.data);
                pen.putImageData(target, 0, 0);
                sheet.drawImage(await doc.embedJpg(await encodeCanvas(canvas, 'image/jpeg', 0.85)), place);
                releaseCanvas(canvas);
            }
        } catch (error) {
            failure ??= error;
            warnings.push(`${files[index].name}: ${messageOf(error)}`);
        }
    }
    if (doc.getPageCount() === 0) throw failure ?? new Error('Add at least one photo.');
    onProgress({ label: 'Saving', fraction: null });
    return { outputs: [{ filename: `${baseNameOf(options.filename || 'scan')}.pdf`, mimeType: 'application/pdf', bytes: await doc.save() }], warnings, facts: [{ label: 'Pages', value: String(doc.getPageCount()) }] };
};
