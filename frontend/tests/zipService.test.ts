import { crc32 } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { createZipBlob, zipBlobs } from '@/service/zipService';

const encode = (text: string) => new TextEncoder().encode(text);

/** Reads a ZIP the way other programs do: from the list at its end. */
const unzip = async (blob: Blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    const files: Record<string, string> = {};
    let at = view.getUint32(end + 16, true);
    for (let index = 0; index < view.getUint16(end + 10, true); index += 1) {
        expect(view.getUint32(at, true)).toBe(0x02014b50);
        const [crc, size, nameLength, offset] = [view.getUint32(at + 16, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint32(at + 42, true)];
        const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
        expect(view.getUint32(offset, true)).toBe(0x04034b50);
        const start = offset + 30 + view.getUint16(offset + 26, true);
        const data = bytes.subarray(start, start + size);
        expect(crc).toBe(crc32(data));
        files[name] = new TextDecoder().decode(data);
        at += 46 + nameLength;
    }
    expect(at).toBe(end);
    return files;
};

describe('zipService', () => {
    it('packs files that other programs can read', async () => {
        const blob = createZipBlob([{ filename: 'a.txt', data: encode('hello') }, { filename: 'रिपोर्ट.txt', data: encode('world') }]);
        expect(blob.type).toBe('application/zip');
        expect(await unzip(blob)).toEqual({ 'a.txt': 'hello', 'रिपोर्ट.txt': 'world' });
    });

    it('packs large files a piece at a time', async () => {
        const large = 'pdf '.repeat(1_300_000);
        expect(await unzip(await zipBlobs([{ filename: 'large.pdf', blob: new Blob([large]) }, { filename: 'empty.txt', blob: new Blob([]) }]))).toEqual({ 'large.pdf': large, 'empty.txt': '' });
    });

    it('throws when there is nothing to pack', async () => {
        expect(() => createZipBlob([])).toThrow('Cannot create a ZIP with no files.');
        await expect(zipBlobs([])).rejects.toThrow('Cannot create a ZIP with no files.');
    });
});
