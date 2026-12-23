/** Turns a photo of a sheet of paper into a flat, clean page. Works on plain RGBA pixels. */
export interface Pixels {
    data: Uint8ClampedArray;
    width: number;
    height: number;
}

export interface Corner {
    x: number;
    y: number;
}

/** Top left, top right, bottom right, bottom left, as fractions of the photo. */
export type Corners = [Corner, Corner, Corner, Corner];

export type ScanFilter = 'original' | 'color' | 'gray' | 'bw';

export const FULL_FRAME: Corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

const grayOf = ({ data, width, height }: Pixels): Float32Array => {
    const gray = new Float32Array(width * height);
    for (let index = 0; index < gray.length; index += 1) gray[index] = (data[index * 4] * 0.299) + (data[(index * 4) + 1] * 0.587) + (data[(index * 4) + 2] * 0.114);
    return gray;
};

/** Box blur through running sums, so the radius does not change the cost. */
const blur = (source: Float32Array, width: number, height: number, radius: number): Float32Array => {
    const pass = (input: Float32Array, lines: number, length: number, step: number, jump: number) => {
        const output = new Float32Array(input.length);
        for (let line = 0; line < lines; line += 1) {
            const base = line * jump;
            let sum = 0;
            let count = 0;
            for (let at = 0; at < Math.min(length, radius); at += 1) { sum += input[base + (at * step)]; count += 1; }
            for (let at = 0; at < length; at += 1) {
                if (at + radius < length) { sum += input[base + ((at + radius) * step)]; count += 1; }
                if (at - radius - 1 >= 0) { sum -= input[base + ((at - radius - 1) * step)]; count -= 1; }
                output[base + (at * step)] = sum / count;
            }
        }
        return output;
    };
    return pass(pass(source, height, width, 1, width), width, height, width, 1);
};

const otsu = (gray: Float32Array): number => {
    const histogram = new Uint32Array(256);
    for (const value of gray) histogram[Math.min(255, Math.max(0, Math.round(value)))] += 1;
    let total = 0;
    histogram.forEach((count, value) => { total += count * value; });
    let below = 0;
    let belowSum = 0;
    let best = 0;
    let threshold = 127;
    for (let value = 0; value < 256; value += 1) {
        below += histogram[value];
        if (below === 0 || below === gray.length) continue;
        belowSum += histogram[value] * value;
        const spread = below * (gray.length - below) * (((belowSum / below) - ((total - belowSum) / (gray.length - below))) ** 2);
        if (spread > best) { best = spread; threshold = value; }
    }
    return threshold;
};

const area = (points: Corner[]): number =>
    Math.abs(points.reduce((sum, point, index) => {
        const next = points[(index + 1) % points.length];
        return sum + (point.x * next.y) - (next.x * point.y);
    }, 0)) / 2;

/**
 * Finds the sheet: the largest bright region on a darker background. Returns null when there is no clear
 * sheet, so the caller can keep the whole photo. Pass a small copy of the photo, about 400 px wide.
 */
export const findCorners = (pixels: Pixels): Corners | null => {
    const { width, height } = pixels;
    const gray = blur(grayOf(pixels), width, height, 2);
    const threshold = otsu(gray);
    const label = new Int32Array(width * height);
    const queue = new Int32Array(width * height);
    let best: { size: number; corners: Corner[] } | null = null;
    for (let start = 0; start < gray.length; start += 1) {
        if (label[start] || gray[start] <= threshold) continue;
        let head = 0;
        let tail = 1;
        queue[0] = start;
        label[start] = 1;
        const low = [Infinity, -Infinity, -Infinity, Infinity];
        const corners: Corner[] = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
        while (head < tail) {
            const at = queue[head];
            head += 1;
            const x = at % width;
            const y = (at - x) / width;
            // The four corners reach furthest along the two diagonals.
            if (x + y < low[0]) { low[0] = x + y; corners[0] = { x, y }; }
            if (x - y > low[1]) { low[1] = x - y; corners[1] = { x: x + 1, y }; }
            if (x + y > low[2]) { low[2] = x + y; corners[2] = { x: x + 1, y: y + 1 }; }
            if (x - y < low[3]) { low[3] = x - y; corners[3] = { x, y: y + 1 }; }
            for (const [next, inside] of [[at - 1, x > 0], [at + 1, x < width - 1], [at - width, y > 0], [at + width, y < height - 1]] as const) {
                if (!inside || label[next] || gray[next] <= threshold) continue;
                label[next] = 1;
                queue[tail] = next;
                tail += 1;
            }
        }
        if (!best || tail > best.size) best = { size: tail, corners };
    }
    if (!best) return null;
    const quad = area(best.corners);
    const share = quad / (width * height);
    // A sheet fills its four corners; a lamp or a table with a pattern does not.
    if (share < 0.15 || share > 0.985 || best.size / quad < 0.75) return null;
    // A little inside the sheet, so no line of the table stays at the edge.
    const middle = { x: best.corners.reduce((sum, { x }) => sum + x, 0) / 4, y: best.corners.reduce((sum, { y }) => sum + y, 0) / 4 };
    return best.corners.map(({ x, y }) => ({ x: Math.min(1, (x + ((middle.x - x) * 0.012)) / width), y: Math.min(1, (y + ((middle.y - y) * 0.012)) / height) })) as Corners;
};

/** Matrix that sends the corners of the result to the corners in the photo. */
const homography = (width: number, height: number, to: Corner[]): number[] => {
    const from = [[0, 0], [width, 0], [width, height], [0, height]];
    const rows: number[][] = [];
    from.forEach(([x, y], index) => {
        rows.push([x, y, 1, 0, 0, 0, -x * to[index].x, -y * to[index].x, to[index].x]);
        rows.push([0, 0, 0, x, y, 1, -x * to[index].y, -y * to[index].y, to[index].y]);
    });
    for (let column = 0; column < 8; column += 1) {
        let pivot = column;
        for (let row = column + 1; row < 8; row += 1) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
        [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
        const lead = rows[column][column] || 1e-12;
        for (let row = 0; row < 8; row += 1) {
            if (row === column) continue;
            const factor = rows[row][column] / lead;
            for (let cell = column; cell < 9; cell += 1) rows[row][cell] -= factor * rows[column][cell];
        }
    }
    return rows.map((row, index) => row[8] / row[index]);
};

const distance = (a: Corner, b: Corner) => Math.hypot(a.x - b.x, a.y - b.y);

/** Cuts the sheet out of the photo and pulls it straight. */
export const straighten = (photo: Pixels, corners: Corners, maxEdge = 2600): Pixels => {
    const points = corners.map(({ x, y }) => ({ x: x * photo.width, y: y * photo.height }));
    let width = Math.max(distance(points[0], points[1]), distance(points[3], points[2]));
    let height = Math.max(distance(points[0], points[3]), distance(points[1], points[2]));
    // Paper sizes are close to 1:1.414; a tilted camera makes the page look shorter than it is.
    const ratio = Math.max(width, height) / Math.max(1, Math.min(width, height));
    if (ratio > 1.3 && ratio < 1.5) {
        if (height > width) height = width * Math.SQRT2;
        else width = height * Math.SQRT2;
    }
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    const m = homography(width, height, points);
    const out = new Uint8ClampedArray(width * height * 4);
    const { data } = photo;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const w = (m[6] * x) + (m[7] * y) + 1;
            const sx = Math.min(photo.width - 1.001, Math.max(0, ((m[0] * x) + (m[1] * y) + m[2]) / w));
            const sy = Math.min(photo.height - 1.001, Math.max(0, ((m[3] * x) + (m[4] * y) + m[5]) / w));
            const x0 = Math.floor(sx);
            const y0 = Math.floor(sy);
            const fx = sx - x0;
            const fy = sy - y0;
            const at = ((y0 * photo.width) + x0) * 4;
            const right = x0 + 1 < photo.width ? 4 : 0;
            const down = y0 + 1 < photo.height ? photo.width * 4 : 0;
            const to = ((y * width) + x) * 4;
            for (let channel = 0; channel < 3; channel += 1) {
                out[to + channel] = (((data[at + channel] * (1 - fx)) + (data[at + right + channel] * fx)) * (1 - fy))
                    + (((data[at + down + channel] * (1 - fx)) + (data[at + down + right + channel] * fx)) * fy);
            }
            out[to + 3] = 255;
        }
    }
    return { data: out, width, height };
};

/** Brightness of the paper around each point, without the ink. */
const paperLight = (gray: Float32Array, width: number, height: number): Float32Array => {
    const radius = Math.max(8, Math.round(Math.max(width, height) / 40));
    const mean = blur(gray, width, height, radius);
    const bright = new Float32Array(gray.length);
    for (let index = 0; index < gray.length; index += 1) bright[index] = Math.max(gray[index], mean[index]);
    return blur(bright, width, height, radius);
};

export const clean = (page: Pixels, filter: ScanFilter): Pixels => {
    if (filter === 'original') return page;
    const { width, height, data } = page;
    const gray = grayOf(page);
    const light = paperLight(gray, width, height);
    const out = new Uint8ClampedArray(data.length);
    // Contrast curve: paper becomes white, ink becomes darker.
    const curve = (value: number) => Math.min(255, Math.max(0, ((value - 0.12) / 0.8) * 255));
    for (let index = 0; index < gray.length; index += 1) {
        const at = index * 4;
        const paper = Math.max(40, light[index]);
        if (filter === 'bw') {
            out[at] = out[at + 1] = out[at + 2] = gray[index] / paper < 0.8 ? 0 : 255;
        } else if (filter === 'gray') {
            out[at] = out[at + 1] = out[at + 2] = curve(gray[index] / paper);
        } else {
            for (let channel = 0; channel < 3; channel += 1) out[at + channel] = curve(data[at + channel] / paper);
        }
        out[at + 3] = 255;
    }
    return { data: out, width, height };
};

/** Black and white pages need one bit for each pixel. */
export const packBits = ({ data, width, height }: Pixels): Uint8Array => {
    const stride = Math.ceil(width / 8);
    const packed = new Uint8Array(stride * height);
    for (let y = 0; y < height; y += 1)
        for (let x = 0; x < width; x += 1)
            if (data[((y * width) + x) * 4] > 127) packed[(y * stride) + (x >> 3)] |= 128 >> (x & 7);
    return packed;
};
