import { afterEach, describe, expect, it } from 'vitest';

import { addMissing } from '@/lib/addMissing.mjs';

const { withResolvers } = Promise;
const { parse } = URL;

afterEach(() => {
    Object.assign(Promise, { withResolvers });
    Object.assign(URL, { parse });
});

describe('addMissing', () => {
    it('gives an older browser what pdf.js calls, also as the text in front of its worker', async () => {
        Reflect.deleteProperty(Promise, 'withResolvers');
        Reflect.deleteProperty(URL, 'parse');
        new Function(`(${addMissing})()`)();

        const kept = Promise.withResolvers<number>();
        kept.resolve(1);
        await expect(kept.promise).resolves.toBe(1);
        const broken = Promise.withResolvers<number>();
        broken.reject(new Error('no'));
        await expect(broken.promise).rejects.toThrow('no');

        expect(URL.parse('/b', 'https://a.example/')?.href).toBe('https://a.example/b');
        expect(URL.parse('/b')).toBeNull();
    });

    it('leaves the functions of a newer browser alone', () => {
        addMissing();
        expect(Promise.withResolvers).toBe(withResolvers);
        expect(URL.parse).toBe(parse);
    });
});
