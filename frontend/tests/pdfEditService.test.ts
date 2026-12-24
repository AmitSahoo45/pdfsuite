import fs from 'node:fs/promises';
import path from 'node:path';
import {
    PDFArray,
    PDFDict,
    PDFDocument,
    PDFName,
    decodePDFRawStream,
    type PDFRawStream,
} from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { flattenEditedPdf } from '@/service/pdfEditService';
import { ProcessingAbortError } from '@/service/processing';
import type { ArrowOverlay, InkOverlay, OverlayObject, PageLayout, TextOverlay, WhiteoutOverlay } from '@/types/editOverlay';

const loadTestFonts = async () => {
    const root = process.cwd();
    const [regular, bold] = await Promise.all([
        fs.readFile(path.join(root, 'public', 'fonts', 'NotoSans-Regular.ttf')),
        fs.readFile(path.join(root, 'public', 'fonts', 'NotoSans-Bold.ttf')),
    ]);
    return {
        regular: new Uint8Array(regular),
        bold: new Uint8Array(bold),
    };
};

const letterLayout = (pageIndex = 0): PageLayout => ({
    pageIndex,
    width: 612,
    height: 792,
    rotation: 0,
    viewBox: [0, 0, 612, 792],
    userUnit: 1,
});

const createSourcePdf = async (pages = 1): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < pages; i++)
        doc.addPage([612, 792]);
    return doc.save();
};

const textOverlay = (content: string, extra: Partial<TextOverlay> = {}): TextOverlay => ({
    id: 'text-1',
    kind: 'text',
    pageIndex: 0,
    x: 72,
    y: 72,
    width: 460,
    height: 40,
    rotation: 0,
    opacity: 1,
    content,
    fontSize: 20,
    color: '#111827',
    align: 'left',
    bold: false,
    ...extra,
});

const flattenText = async (overlay: TextOverlay): Promise<PDFDocument> => {
    const result = await flattenEditedPdf({
        sourceBytes: await createSourcePdf(1),
        overlays: [overlay],
        images: {},
        pageLayouts: [letterLayout()],
        originalFilename: 'sample.pdf',
        fonts: await loadTestFonts(),
    });
    return PDFDocument.load(result.bytes);
};

const latin1 = new TextDecoder('latin1');

const decodeStream = (stream: unknown): string =>
    latin1.decode(decodePDFRawStream(stream as PDFRawStream).decode());

/** The decoded content streams of a page, in drawing order. */
const readPageContent = (doc: PDFDocument, pageIndex = 0): string => {
    const contents = doc.getPages()[pageIndex].node.Contents();
    const streams = contents instanceof PDFArray
        ? contents.asArray().map((entry) => doc.context.lookup(entry))
        : [contents];
    return streams.map(decodeStream).join('\n');
};

/**
 * The text a page draws, glyph by glyph in drawing order, read back through the embedded font's
 * ToUnicode map. A conjunct drawn as one glyph comes back as all of its characters.
 */
const readDrawnGlyphs = (doc: PDFDocument, pageIndex = 0): string => {
    const fonts = doc.getPages()[pageIndex].node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
    const toUnicode = new Map<string, string>();
    for (const [, value] of fonts?.entries() ?? []) {
        const cmap = decodeStream(doc.context.lookup(value, PDFDict).lookup(PDFName.of('ToUnicode')));
        for (const [, code, unicode] of cmap.matchAll(/<([0-9A-Fa-f]{4})> <([0-9A-Fa-f]+)>/g)) {
            const units = (unicode.match(/.{4}/g) ?? []).map((unit) => parseInt(unit, 16));
            toUnicode.set(code.toUpperCase(), String.fromCharCode(...units));
        }
    }

    let text = '';
    for (const [, hex] of readPageContent(doc, pageIndex).matchAll(/<([0-9A-Fa-f]+)>/g)) {
        for (const code of hex.match(/.{4}/g) ?? [])
            text += toUnicode.get(code.toUpperCase()) ?? '\uFFFD';
    }
    return text;
};

describe('pdfEditService', () => {
    it('flattens text, rect, and ink overlays into a valid PDF', async () => {
        const sourceBytes = await createSourcePdf(1);
        const fonts = await loadTestFonts();
        const overlays: OverlayObject[] = [
            {
                id: 'text-1',
                kind: 'text',
                pageIndex: 0,
                x: 72,
                y: 72,
                width: 200,
                height: 40,
                rotation: 0,
                opacity: 1,
                content: 'Hello PDF',
                fontSize: 18,
                color: '#111827',
                align: 'left',
                bold: false,
            },
            {
                id: 'rect-1',
                kind: 'rect',
                pageIndex: 0,
                x: 80,
                y: 140,
                width: 120,
                height: 60,
                rotation: 0,
                opacity: 1,
                stroke: '#dc2626',
                fill: null,
                strokeWidth: 2,
            },
            {
                id: 'ink-1',
                kind: 'ink',
                pageIndex: 0,
                rotation: 0,
                opacity: 1,
                stroke: '#111827',
                strokeWidth: 3,
                points: [
                    { x: 100, y: 400 },
                    { x: 140, y: 430 },
                    { x: 180, y: 410 },
                ],
            },
        ];

        const result = await flattenEditedPdf({
            sourceBytes,
            overlays,
            images: {},
            pageLayouts: [letterLayout()],
            originalFilename: 'sample.pdf',
            fonts,
        });

        expect(result.filename).toBe('sample_edited.pdf');
        expect(result.bytes[0]).toBe(0x25);
        expect(result.bytes[1]).toBe(0x50);
        expect(result.bytes[2]).toBe(0x44);
        expect(result.bytes[3]).toBe(0x46);

        const output = await PDFDocument.load(result.bytes);
        expect(output.getPageCount()).toBe(1);
    });

    it('aborts flattening when the signal is aborted', async () => {
        const sourceBytes = await createSourcePdf(2);
        const controller = new AbortController();
        controller.abort();

        await expect(flattenEditedPdf({
            sourceBytes,
            overlays: [],
            images: {},
            pageLayouts: [letterLayout(0), letterLayout(1)],
            originalFilename: 'doc.pdf',
            signal: controller.signal,
        })).rejects.toBeInstanceOf(ProcessingAbortError);
    });
});

describe('pdfEditService text shaping', () => {
    it('draws Latin text with one plain text operator, as before', async () => {
        const doc = await flattenText(textOverlay('Hello PDF, Café ₹100'));
        const content = readPageContent(doc);

        expect(content.match(/\bTj\b/g)).toHaveLength(1);
        expect(content).not.toMatch(/\bTJ\b/);
        expect(content).not.toMatch(/\bTs\b/);
        expect(readDrawnGlyphs(doc)).toBe('Hello PDF, Café ₹100');
    });

    it.each([
        ['नमस्ते', false],
        ['हिन्दी हिंदी', true],
        ['मैं हिंदी में लिखना चाहता हूँ और यह वाक्य सही दिखना चाहिए।', false],
        ['क्ष त्र ज्ञ श्र र्क कर्म', true],
    ])('flattens Devanagari text %s (bold: %s)', async (content, bold) => {
        const doc = await flattenText(textOverlay(content, { bold }));
        expect(doc.getPageCount()).toBe(1);
        expect(readPageContent(doc)).toMatch(/\bTJ\b/);
    });

    it('shapes Hindi the way it is read: matra first, conjuncts as one glyph', async () => {
        // "बिल" is drawn i-matra, ba, la. "क्ष" is one glyph that stands for three characters.
        expect(readDrawnGlyphs(await flattenText(textOverlay('बिल')))).toBe('\u093f\u092c\u0932');
        expect(readDrawnGlyphs(await flattenText(textOverlay('क्ष')))).toBe('क्ष');

        const conjunct = readPageContent(await flattenText(textOverlay('क्ष')));
        expect(conjunct).toMatch(/\[ ?<[0-9A-Fa-f]{4}> ?\] TJ/);
    });

    it('shapes the Hindi part of a line that starts with Latin text', async () => {
        const doc = await flattenText(textOverlay('Invoice बिल 123'));
        const content = readPageContent(doc);

        expect(readDrawnGlyphs(doc)).toBe('Invoice \u093f\u092c\u0932 123');
        expect(content.match(/\bTj\b/g)).toHaveLength(1);
        expect(content.match(/\bTJ\b/g)).toHaveLength(1);
    });

    it('places marks where the font positions them', async () => {
        // The long u matra sits 221/1000 em to the left of the pen after "क".
        const content = readPageContent(await flattenText(textOverlay('कू')));
        expect(content).toMatch(/\[ ?<[0-9A-Fa-f]{4}> 221 <[0-9A-Fa-f]{4}> ?\] TJ/);
    });

    it('keeps a mixed line as wide as its parts and aligns it from that width', async () => {
        const left = readPageContent(await flattenText(textOverlay('Invoice बिल', { align: 'left' })));
        const right = readPageContent(await flattenText(textOverlay('Invoice बिल', { align: 'right' })));
        const origins = (content: string): number[] =>
            [...content.matchAll(/1 0 0 1 ([-0-9.]+) [-0-9.]+ Tm/g)].map((match) => Number(match[1]));

        const [leftLatin, leftHindi] = origins(left);
        const [rightLatin, rightHindi] = origins(right);
        // "बिल" advances 259 + 571 + 678 font units at 20 pt.
        const hindiWidth = (259 + 571 + 678) * 20 / 1000;
        expect(leftLatin).toBeCloseTo(72, 3);
        expect(rightHindi + hindiWidth).toBeCloseTo(72 + 460, 3);
        expect(rightHindi - rightLatin).toBeCloseTo(leftHindi - leftLatin, 3);
    });

    it('continues a rotated line along its own baseline', async () => {
        const matrices = (content: string): number[][] =>
            [...content.matchAll(/((?:[-0-9.e]+ ){6})Tm/g)].map((match) => match[1].trim().split(' ').map(Number));

        const flat = matrices(readPageContent(await flattenText(textOverlay('Invoice बिल'))));
        const rotated = matrices(readPageContent(await flattenText(textOverlay('Invoice बिल', { rotation: 30 }))));
        expect(rotated).toHaveLength(2);

        const latinWidth = flat[1][4] - flat[0][4];
        const [cos, sin] = rotated[0];
        expect(Math.abs(sin)).toBeCloseTo(0.5, 3);
        expect(rotated[1].slice(0, 4)).toEqual(rotated[0].slice(0, 4));
        expect(rotated[1][4] - rotated[0][4]).toBeCloseTo(cos * latinWidth, 3);
        expect(rotated[1][5] - rotated[0][5]).toBeCloseTo(sin * latinWidth, 3);
    });

    it('draws Hindi text with the opacity of its overlay', async () => {
        const doc = await flattenText(textOverlay('नमस्ते', { opacity: 0.4 }));
        const states = doc.getPages()[0].node.Resources()?.lookup(PDFName.of('ExtGState'), PDFDict);
        const [name, state] = states?.entries()[0] ?? [];

        expect(states?.entries()).toHaveLength(1);
        expect(doc.context.lookup(state, PDFDict).lookup(PDFName.of('ca'))?.toString()).toBe('0.4');
        expect(readPageContent(doc)).toContain(`${name} gs`);
    });

    describe('lines that can be seen through', () => {
        const pen = { pageIndex: 0, rotation: 0, opacity: 0.4, stroke: '#ff0000', strokeWidth: 12 };
        const ink: InkOverlay = { ...pen, id: 'ink-1', kind: 'ink', points: [{ x: 100, y: 100 }, { x: 150, y: 120 }, { x: 200, y: 90 }, { x: 240, y: 160 }] };
        const arrow: ArrowOverlay = { ...pen, id: 'arrow-1', kind: 'arrow', x1: 100, y1: 300, x2: 300, y2: 300 };

        const draw = async (overlay: OverlayObject) => {
            const { bytes } = await flattenEditedPdf({ sourceBytes: await createSourcePdf(1), overlays: [overlay], images: {}, pageLayouts: [letterLayout()], originalFilename: 'sample.pdf' });
            const doc = await PDFDocument.load(bytes);
            const operators = readPageContent(doc).split('\n').map((line) => line.trim().split(' ').at(-1));
            const states = doc.getPages()[0].node.Resources()?.lookup(PDFName.of('ExtGState'), PDFDict).values() ?? [];
            return { content: readPageContent(doc), count: (name: string) => operators.filter((operator) => operator === name).length, opacity: states.map((state) => doc.context.lookup(state, PDFDict).get(PDFName.of('CA'))?.toString()) };
        };

        it('draws a drawing with one stroke, so it is not darker where its pieces meet', async () => {
            const { content, count, opacity } = await draw(ink);
            expect([count('m'), count('l'), count('S')]).toEqual([1, 3, 1]);
            expect(opacity).toEqual(['0.4']);
            expect(content).toContain('100 692 m');
            expect(content).toContain('240 632 l');
        });

        it('draws an arrow together with its head', async () => {
            const { content, count } = await draw(arrow);
            expect([count('m'), count('l'), count('S')]).toEqual([2, 3, 1]);
            expect(content.match(/^300 492 l$/gm)).toHaveLength(2);
        });

        it('leaves a dot for a tap', async () => {
            const { content, count } = await draw({ ...ink, points: [{ x: 50, y: 60 }, { x: 50, y: 60 }] });
            expect(content).toMatch(/^1 J$/m);
            expect([count('m'), count('l'), count('S')]).toEqual([1, 1, 1]);
        });
    });
});

describe('pdfEditService annotations', () => {
    const whiteout = (extra: Partial<WhiteoutOverlay>): WhiteoutOverlay => ({
        id: 'whiteout-1',
        kind: 'whiteout',
        pageIndex: 0,
        x: 95,
        y: 157,
        width: 310,
        height: 40,
        rotation: 0,
        opacity: 1,
        color: '#FFFFFF',
        ...extra,
    });

    const flatten = async (sourceBytes: Uint8Array, overlays: OverlayObject[]): Promise<PDFDocument> => {
        const result = await flattenEditedPdf({
            sourceBytes,
            overlays,
            images: {},
            pageLayouts: [letterLayout()],
            originalFilename: 'form.pdf',
            fonts: await loadTestFonts(),
        });
        return PDFDocument.load(result.bytes);
    };

    /** A filled-in form: "ssn" covers PDF y 600..630 (viewport y 162..192), "keep" is below it. */
    const createFormPdf = async (): Promise<Uint8Array> => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([612, 792]);
        const form = doc.getForm();
        const ssn = form.createTextField('ssn');
        ssn.setText('SSN 123-45-6789');
        ssn.addToPage(page, { x: 100, y: 600, width: 300, height: 30 });
        const keep = form.createTextField('keep');
        keep.setText('KEEP ME');
        keep.addToPage(page, { x: 100, y: 500, width: 300, height: 30 });
        return doc.save();
    };

    const createStampPdf = async (rect: number[]): Promise<Uint8Array> => {
        const doc = await PDFDocument.create();
        const page = doc.addPage([612, 792]);
        const appearance = doc.context.register(doc.context.stream('1 0 0 rg 0 0 10 10 re f', {
            Type: 'XObject',
            Subtype: 'Form',
            BBox: [0, 0, 10, 10],
        }));
        page.node.addAnnot(doc.context.register(doc.context.obj({
            Type: 'Annot',
            Subtype: 'Stamp',
            Rect: rect,
            F: 4,
            AP: { N: appearance },
        })));
        return doc.save();
    };

    const fieldNames = (doc: PDFDocument): string[] => doc.getForm().getFields().map((field) => field.getName());

    const annotationCount = (doc: PDFDocument): number => {
        const annots = doc.context.lookup(doc.getPages()[0].node.get(PDFName.of('Annots')));
        return annots instanceof PDFArray ? annots.size() : 0;
    };

    it('puts a whiteout over a filled form field on top of the field', async () => {
        const doc = await flatten(await createFormPdf(), [whiteout({})]);
        const content = readPageContent(doc);

        expect(fieldNames(doc)).toEqual(['keep']);
        expect(annotationCount(doc)).toBe(1);
        // The field is painted into the page first, then the whiteout over it.
        expect(content).toMatch(/ Do\b/);
        expect(content.indexOf(' Do')).toBeLessThan(content.indexOf('1 1 1 rg'));
    });

    it('leaves form fields that no edit touches', async () => {
        const doc = await flatten(await createFormPdf(), [whiteout({ y: 400 })]);

        expect(fieldNames(doc)).toEqual(['ssn', 'keep']);
        expect(annotationCount(doc)).toBe(2);
        expect(readPageContent(doc)).not.toMatch(/ Do\b/);
    });

    it('counts every line a text box wraps onto', async () => {
        // The box ends at viewport y 92, its third line reaches below 142: the stamp is under that line.
        const sourceBytes = await createStampPdf([80, 657, 90, 667]);
        const text = textOverlay('one two three four five six', { x: 72, y: 72, width: 100, height: 20 });

        expect(annotationCount(await flatten(sourceBytes, [text]))).toBe(0);
        expect(annotationCount(await flatten(sourceBytes, [{ ...text, content: 'one' }]))).toBe(1);
    });

    it('uses the turned shape of a rotated edit', async () => {
        // Turned a quarter around its centre (200, 110), the box spans viewport x 190..210, y 10..210.
        const sourceBytes = await createStampPdf([195, 762, 205, 772]);
        const box = whiteout({ x: 100, y: 100, width: 200, height: 20 });

        expect(annotationCount(await flatten(sourceBytes, [box]))).toBe(1);
        expect(annotationCount(await flatten(sourceBytes, [{ ...box, rotation: 90 }]))).toBe(0);
    });
});
