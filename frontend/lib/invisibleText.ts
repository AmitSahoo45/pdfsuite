import { PDFHexString, PDFOperator, PDFOperatorNames, PDFNumber, type PDFDocument, type PDFPage, type PDFRef } from 'pdf-lib';

import { viewportPointToPdfAngle } from '@/lib/editCoords';
import { asDrawn } from '@/lib/placedText';
import type { PageLayout } from '@/types/editOverlay';

/** One word where it stands on the displayed page, in the unit of the page from the top left. */
export interface PlacedWord {
    text: string;
    left: number;
    right: number;
    top: number;
    bottom: number;
}

/**
 * A complete TrueType font with one empty glyph. Selectable text over a picture needs a font, but the
 * letters are never drawn, so this covers every writing system in under a kilobyte.
 */
const emptyFont = (): Uint8Array => {
    const table = (size: number, write: (view: DataView) => void) => {
        const view = new DataView(new ArrayBuffer(size));
        write(view);
        return new Uint8Array(view.buffer);
    };
    const name = 'NoGlyph';
    const tables: [string, Uint8Array][] = [
        ['OS/2', table(78, (v) => { v.setUint16(0, 1); v.setInt16(2, 500); v.setUint16(4, 400); v.setUint16(6, 5); v.setUint16(62, 0x40); v.setUint16(64, 0); v.setUint16(66, 0xffff); v.setInt16(68, 800); v.setInt16(70, -200); v.setUint16(74, 800); v.setUint16(76, 200); })],
        ['cmap', table(36, (v) => { v.setUint16(2, 1); v.setUint16(4, 3); v.setUint16(6, 1); v.setUint32(8, 12); v.setUint16(12, 4); v.setUint16(14, 24); v.setUint16(18, 2); v.setUint16(20, 2); v.setUint16(26, 0xffff); v.setUint16(30, 0xffff); v.setInt16(32, 1); })],
        ['glyf', new Uint8Array(4)],
        ['head', table(54, (v) => { v.setUint32(0, 0x10000); v.setUint32(4, 0x10000); v.setUint32(12, 0x5f0f3cf5); v.setUint16(18, 1000); v.setInt16(42, 500); v.setUint16(46, 8); v.setInt16(48, 2); })],
        ['hhea', table(36, (v) => { v.setUint32(0, 0x10000); v.setInt16(4, 800); v.setInt16(6, -200); v.setUint16(10, 500); v.setInt16(18, 1); v.setUint16(34, 1); })],
        ['hmtx', table(6, (v) => { v.setUint16(0, 500); })],
        ['loca', new Uint8Array(6)],
        ['maxp', table(32, (v) => { v.setUint32(0, 0x10000); v.setUint16(4, 2); v.setUint16(14, 1); })],
        ['name', table(18 + name.length * 2, (v) => {
            v.setUint16(2, 1); v.setUint16(4, 18); v.setUint16(6, 3); v.setUint16(8, 1); v.setUint16(10, 0x409); v.setUint16(12, 6); v.setUint16(14, name.length * 2);
            [...name].forEach((letter, index) => v.setUint16(18 + (index * 2), letter.charCodeAt(0)));
        })],
        ['post', table(32, (v) => { v.setUint32(0, 0x30000); })],
    ];
    const pad = (size: number) => (size + 3) & ~3;
    const total = 12 + (tables.length * 16) + tables.reduce((sum, [, data]) => sum + pad(data.length), 0);
    const font = new Uint8Array(total);
    const view = new DataView(font.buffer);
    view.setUint32(0, 0x10000);
    view.setUint16(4, tables.length);
    view.setUint16(6, 128);
    view.setUint16(8, 3);
    view.setUint16(10, (tables.length * 16) - 128);
    const sum = (from: number, size: number) => {
        let value = 0;
        for (let at = from; at < from + pad(size); at += 4) value = (value + view.getUint32(at)) >>> 0;
        return value;
    };
    let offset = 12 + (tables.length * 16);
    let head = 0;
    tables.forEach(([tag, data], index) => {
        const at = 12 + (index * 16);
        [...tag].forEach((letter, position) => view.setUint8(at + position, letter.charCodeAt(0)));
        font.set(data, offset);
        view.setUint32(at + 4, sum(offset, data.length));
        view.setUint32(at + 8, offset);
        view.setUint32(at + 12, data.length);
        if (tag === 'head') head = offset;
        offset += pad(data.length);
    });
    view.setUint32(head + 8, (0xb1b0afba - sum(0, total)) >>> 0);
    return font;
};

const TO_UNICODE = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
1 beginbfrange
<0000> <FFFF> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;

const fonts = new WeakMap<PDFDocument, PDFRef>();

const fontOf = (doc: PDFDocument): PDFRef => {
    const known = fonts.get(doc);
    if (known) return known;
    const { context } = doc;
    // Every code points at glyph 1.
    const map = new Uint8Array(131_072);
    for (let index = 1; index < map.length; index += 2) map[index] = 1;
    const file = emptyFont();
    const descriptor = context.register(context.obj({
        Type: 'FontDescriptor', FontName: 'NoGlyph', Flags: 5, FontBBox: [0, -200, 500, 800], ItalicAngle: 0, Ascent: 800, Descent: -200, CapHeight: 800, StemV: 80,
        FontFile2: context.register(context.flateStream(file, { Length1: file.length })),
    }));
    const descendant = context.register(context.obj({
        Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'NoGlyph', DW: 500, FontDescriptor: descriptor,
        CIDSystemInfo: { Registry: PDFHexString.of('41646F6265'), Ordering: PDFHexString.of('4964656E74697479'), Supplement: 0 },
        CIDToGIDMap: context.register(context.flateStream(map)),
    }));
    const ref = context.register(context.obj({
        Type: 'Font', Subtype: 'Type0', BaseFont: 'NoGlyph', Encoding: 'Identity-H', DescendantFonts: [descendant], ToUnicode: context.register(context.flateStream(TO_UNICODE)),
    }));
    fonts.set(doc, ref);
    return ref;
};

const number = (value: number) => PDFNumber.of(Math.round(value * 1000) / 1000);

/** Writes words that can be searched, selected and copied but are not seen. */
export const addInvisibleWords = (doc: PDFDocument, page: PDFPage, layout: PageLayout, words: PlacedWord[]): void => {
    if (words.length === 0) return;
    const key = page.node.newFontDictionary('NoGlyph', fontOf(doc));
    const operators = [PDFOperator.of(PDFOperatorNames.PushGraphicsState), PDFOperator.of(PDFOperatorNames.BeginText), PDFOperator.of(PDFOperatorNames.SetTextRenderingMode, [PDFNumber.of(3)])];
    for (const word of words) {
        const size = Math.max(0.1, word.bottom - word.top);
        const baseline = word.bottom - (size * 0.2);
        const { point, rotateDeg } = viewportPointToPdfAngle(layout, { x: word.left, y: baseline });
        const angle = (rotateDeg * Math.PI) / 180;
        const text = asDrawn(word.text);
        const scale = ((word.right - word.left) / (text.length * size * 0.5)) * 100;
        const codes = Array.from({ length: text.length + 1 }, (_, index) => (index < text.length ? text.charCodeAt(index) : 32).toString(16).padStart(4, '0')).join('');
        operators.push(
            PDFOperator.of(PDFOperatorNames.SetFontAndSize, [key, number(size)]),
            PDFOperator.of(PDFOperatorNames.SetTextHorizontalScaling, [number(Math.max(1, scale))]),
            PDFOperator.of(PDFOperatorNames.SetTextMatrix, [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), point.x, point.y].map(number)),
            PDFOperator.of(PDFOperatorNames.ShowText, [PDFHexString.of(codes)]),
        );
    }
    operators.push(PDFOperator.of(PDFOperatorNames.EndText), PDFOperator.of(PDFOperatorNames.PopGraphicsState));
    page.pushOperators(...operators);
};

