export interface ZipEntry {
    filename: string;
    data: Uint8Array;
}

export interface ZipFile {
    filename: string;
    blob: Blob;
}

const textEncoder = new TextEncoder();

/** General purpose bit 11: names are UTF-8. Without it Windows shows Hindi or accented names as garbage. */
const UTF8_NAMES = 0x0800;

const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
    }
    return table;
})();

/** Checksum of a file that may come in several pieces: hand the result of one piece to the next. */
const crc32 = (bytes: Uint8Array, before = 0): number => {
    let c = before ^ 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
};

/** Numbers of 2 or 4 bytes, one after another, and the name at the end. */
const record = (fields: [size: 2 | 4, value: number][], name: Uint8Array): Uint8Array<ArrayBuffer> => {
    const length = fields.reduce((sum, [size]) => sum + size, 0);
    const bytes = new Uint8Array(length + name.length);
    const view = new DataView(bytes.buffer);
    let at = 0;
    for (const [size, value] of fields) {
        if (size === 2) view.setUint16(at, value, true);
        else view.setUint32(at, value, true);
        at += size;
    }
    bytes.set(name, at);
    return bytes;
};

interface Part {
    filename: string;
    crc: number;
    size: number;
    body: BlobPart;
}

/** Files are stored as they are, because PDFs and pictures do not get smaller. */
const pack = (parts: Part[]): Blob => {
    if (parts.length === 0) throw new Error('Cannot create a ZIP with no files.');
    const local: BlobPart[] = [];
    const central: Uint8Array<ArrayBuffer>[] = [];
    let offset = 0;
    for (const { filename, crc, size, body } of parts) {
        const name = textEncoder.encode(filename);
        const shared: [2 | 4, number][] = [[2, 20], [2, UTF8_NAMES], [2, 0], [2, 0], [2, 0], [4, crc], [4, size], [4, size], [2, name.length], [2, 0]];
        const header = record([[4, 0x04034b50], ...shared], name);
        local.push(header, body);
        central.push(record([[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]], name));
        offset += header.length + size;
    }
    const centralSize = central.reduce((sum, { length }) => sum + length, 0);
    const end = record([[4, 0x06054b50], [2, 0], [2, 0], [2, parts.length], [2, parts.length], [4, centralSize], [4, offset], [2, 0]], new Uint8Array());
    return new Blob([...local, ...central, end], { type: 'application/zip' });
};

export const createZipBlob = (entries: ZipEntry[]): Blob =>
    pack(entries.map(({ filename, data }) => ({ filename, crc: crc32(data), size: data.length, body: data as BlobPart })));

const PIECE = 4 * 1_048_576;

/** Reads a piece at a time, so that many large files neither fill the memory nor stop the page. */
export const zipBlobs = async (files: ZipFile[]): Promise<Blob> => {
    const parts: Part[] = [];
    for (const { filename, blob } of files) {
        let crc = 0;
        for (let at = 0; at < blob.size; at += PIECE) crc = crc32(new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer()), crc);
        parts.push({ filename, crc, size: blob.size, body: blob });
    }
    return pack(parts);
};
