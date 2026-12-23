/** Builds a small ICC version 2 profile for sRGB, so that PDF/A files can say what their colours mean. */
export const srgbProfile = (): Uint8Array => {
    const ascii = (text: string) => [...text].map((letter) => letter.charCodeAt(0));
    const u32 = (value: number) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    const fixed = (value: number) => u32(Math.round(value * 65536));
    const xyz = (x: number, y: number, z: number) => [...ascii('XYZ '), 0, 0, 0, 0, ...fixed(x), ...fixed(y), ...fixed(z)];
    const name = 'sRGB IEC61966-2.1';
    const curve = [...ascii('curv'), 0, 0, 0, 0, ...u32(1024)];
    for (let index = 0; index < 1024; index += 1) {
        const signal = index / 1023;
        const light = Math.round((signal <= 0.04045 ? signal / 12.92 : ((signal + 0.055) / 1.055) ** 2.4) * 65535);
        curve.push(light >> 8, light & 255);
    }
    const tags: [string, number[]][] = [
        ['desc', [...ascii('desc'), 0, 0, 0, 0, ...u32(name.length + 1), ...ascii(name), 0, ...new Array(78).fill(0)]],
        ['cprt', [...ascii('text'), 0, 0, 0, 0, ...ascii('No copyright, use freely'), 0]],
        ['wtpt', xyz(0.9505, 1, 1.0891)],
        // sRGB primaries adapted to the D50 white that ICC profiles use.
        ['rXYZ', xyz(0.43607, 0.22249, 0.01392)],
        ['gXYZ', xyz(0.38515, 0.71687, 0.09708)],
        ['bXYZ', xyz(0.14307, 0.06061, 0.7141)],
        ['rTRC', curve],
        ['gTRC', curve],
        ['bTRC', curve],
    ];
    const table: number[] = [...u32(tags.length)];
    const data: number[] = [];
    const start = 128 + 4 + (tags.length * 12);
    let curveAt = 0;
    for (const [tag, value] of tags) {
        // The three curves are the same, so they share one place.
        const shared = value === curve && curveAt > 0;
        const offset = shared ? curveAt : start + data.length;
        if (value === curve) curveAt = offset;
        table.push(...ascii(tag), ...u32(offset), ...u32(value.length));
        if (shared) continue;
        data.push(...value);
        while (data.length % 4) data.push(0);
    }
    const header = [
        ...u32(start + data.length), 0, 0, 0, 0, ...u32(0x02100000), ...ascii('mntrRGB XYZ '),
        7, 206, 0, 2, 0, 9, 0, 6, 0, 49, 0, 0, ...ascii('acsp'), ...new Array(24).fill(0), ...u32(0),
        ...fixed(0.9642), ...fixed(1), ...fixed(0.82491), ...new Array(48).fill(0),
    ];
    return new Uint8Array([...header, ...table, ...data]);
};
