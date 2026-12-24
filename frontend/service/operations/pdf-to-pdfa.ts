import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream, type PDFObject, type PDFPage } from 'pdf-lib';

import { contentOf, pageContent, tokens } from '@/lib/contentStream';
import { ENGINES, loadAsset } from '@/lib/engineAssets';
import { fontkit } from '@/lib/fontkit';
import { count } from '@/lib/format';
import { loadUnprotectedPdf } from '@/lib/pdfEncryption';
import { openPdfjs } from '@/lib/pdfjs';
import { replaceByPicture, wordsOnPage } from '@/lib/pictureText';
import { savePdf } from '@/lib/savePdf';
import { srgbProfile } from '@/lib/srgbProfile';
import { throwIfAborted } from '@/service/processing';
import type { Operation } from '@/types/operation';

import { eachFile, pageLayoutsOf, pdfOutput, readBytes } from './shared';
import { type PdfToPdfaOptions } from './options';

export { DEFAULT_PDF_TO_PDFA_OPTIONS, type PdfToPdfaOptions } from './options';

const N = PDFName.of;
const nameText = (object: PDFObject | undefined) => (object instanceof PDFName ? object.decodeText() : '');

/** Dictionaries and forms a page draws with, each visited once. */
const resourcesOf = (doc: PDFDocument, page: PDFPage): { dict: PDFDict; content: Uint8Array }[] => {
    const seen = new Set<PDFObject>();
    const found: { dict: PDFDict; content: Uint8Array }[] = [];
    const own = page.node.Resources() ?? doc.context.obj({}) as PDFDict;
    // PDF/A wants resources on the page itself, not inherited.
    page.node.set(N('Resources'), own);
    const visit = (dict: PDFDict, content: Uint8Array) => {
        found.push({ dict, content });
        const enter = (stream: PDFObject | undefined) => {
            if (!(stream instanceof PDFStream) || seen.has(stream)) return;
            seen.add(stream);
            let inner = stream.dict.lookupMaybe(N('Resources'), PDFDict);
            if (!inner) {
                inner = dict;
                stream.dict.set(N('Resources'), dict);
            }
            visit(inner, contentOf(stream));
        };
        dict.lookupMaybe(N('XObject'), PDFDict)?.entries().forEach(([, ref]) => {
            const object = doc.context.lookup(ref);
            if (object instanceof PDFStream && nameText(object.dict.lookup(N('Subtype'))) === 'Form') enter(object);
        });
        dict.lookupMaybe(N('Pattern'), PDFDict)?.entries().forEach(([, ref]) => enter(doc.context.lookup(ref)));
        dict.lookupMaybe(N('ExtGState'), PDFDict)?.entries().forEach(([, ref]) => {
            const mask = doc.context.lookupMaybe(ref, PDFDict)?.lookup(N('SMask'));
            if (mask instanceof PDFDict) enter(mask.lookup(N('G')));
        });
    };
    visit(own, pageContent(page));
    page.node.Annots()?.asArray().forEach((ref) => {
        const normal = doc.context.lookupMaybe(ref, PDFDict)?.lookupMaybe(N('AP'), PDFDict)?.lookup(N('N'));
        const streams = normal instanceof PDFDict ? normal.values().map((value) => doc.context.lookup(value)) : [normal];
        for (const stream of streams) {
            if (!(stream instanceof PDFStream) || seen.has(stream)) continue;
            seen.add(stream);
            const inner = stream.dict.lookupMaybe(N('Resources'), PDFDict) ?? doc.context.obj({}) as PDFDict;
            stream.dict.set(N('Resources'), inner);
            visit(inner, contentOf(stream));
        }
    });
    return found;
};

/** True when a colour space needs printing inks that the sRGB output intent cannot describe. */
const usesInk = (doc: PDFDocument, object: PDFObject | undefined, depth = 0): boolean => {
    const space = object instanceof PDFRef ? doc.context.lookup(object) : object;
    if (depth > 6 || !space) return false;
    if (space instanceof PDFName) return ['DeviceCMYK', 'CMYK'].includes(space.decodeText());
    if (!(space instanceof PDFArray)) return false;
    const kind = nameText(space.lookup(0));
    if (kind === 'ICCBased') return false;
    if (kind === 'Indexed' || kind === 'Pattern') return usesInk(doc, space.get(1), depth + 1);
    if (kind === 'Separation' || kind === 'DeviceN') return usesInk(doc, space.get(2), depth + 1);
    return ['DeviceCMYK', 'CMYK'].includes(kind);
};

const fontFileOf = (font: PDFDict): boolean => {
    const descriptor = font.lookupMaybe(N('FontDescriptor'), PDFDict);
    return Boolean(descriptor && ['FontFile', 'FontFile2', 'FontFile3'].some((key) => descriptor.lookup(N(key)) instanceof PDFStream));
};

const isEmbedded = (font: PDFDict): boolean => {
    const kind = nameText(font.lookup(N('Subtype')));
    if (kind === 'Type3') return true;
    if (kind !== 'Type0') return fontFileOf(font);
    const inner = font.lookupMaybe(N('DescendantFonts'), PDFArray)?.lookup(0);
    return inner instanceof PDFDict && fontFileOf(inner);
};

const SANS: [RegExp, string][] = [
    [/^(Helvetica|Arial)(MT)?$/, 'Regular'], [/^(Helvetica|Arial)[-,]?Bold(MT)?$/, 'Bold'],
    [/^(Helvetica|Arial)[-,]?(Oblique|Italic)(MT)?$/, 'Italic'], [/^(Helvetica|Arial)[-,]?Bold(Oblique|Italic)(MT)?$/, 'BoldItalic'],
];

/** Liberation Sans has the same letter widths as Helvetica and Arial, so it can take their place without moving anything. */
const embedSans = async (doc: PDFDocument, font: PDFDict, cache: Map<string, { file: PDFRef; widths: number[]; box: number[]; ascent: number; descent: number }>): Promise<boolean> => {
    const base = nameText(font.lookup(N('BaseFont'))).replace(/^[A-Z]{6}\+/, '').replace(/\s/g, '');
    const style = SANS.find(([pattern]) => pattern.test(base))?.[1];
    const encoding = font.lookup(N('Encoding'));
    if (!style || nameText(font.lookup(N('Subtype'))) === 'Type0' || (encoding && nameText(encoding) !== 'WinAnsiEncoding')) return false;
    if (!cache.has(style)) {
        const bytes = await loadAsset(`${ENGINES.pdfjs}/standard_fonts/LiberationSans-${style}.ttf`);
        const opened = (fontkit as unknown as { create: (data: Uint8Array) => { unitsPerEm: number; ascent: number; descent: number; bbox: { minX: number; minY: number; maxX: number; maxY: number }; glyphForCodePoint: (code: number) => { advanceWidth: number } } }).create(bytes);
        const scale = 1000 / opened.unitsPerEm;
        const latin = new TextDecoder('windows-1252');
        const widths = Array.from({ length: 224 }, (_, index) => {
            const code = latin.decode(new Uint8Array([index + 32])).codePointAt(0) ?? 32;
            return Math.round(opened.glyphForCodePoint(code < 160 && code > 126 ? 0x2022 : code).advanceWidth * scale);
        });
        cache.set(style, {
            file: doc.context.register(doc.context.flateStream(bytes, { Length1: bytes.length })), widths,
            box: [opened.bbox.minX, opened.bbox.minY, opened.bbox.maxX, opened.bbox.maxY].map((value) => Math.round(value * scale)),
            ascent: Math.round(opened.ascent * scale), descent: Math.round(opened.descent * scale),
        });
    }
    const { file, widths, box, ascent, descent } = cache.get(style)!;
    const name = `LiberationSans${style === 'Regular' ? '' : `-${style}`}`;
    for (const [key, value] of Object.entries({
        Type: 'Font', Subtype: 'TrueType', BaseFont: name, Encoding: 'WinAnsiEncoding', FirstChar: 32, LastChar: 255, Widths: widths,
        FontDescriptor: doc.context.register(doc.context.obj({
            Type: 'FontDescriptor', FontName: name, Flags: 32 + (style.includes('Italic') ? 64 : 0), FontBBox: box, ItalicAngle: style.includes('Italic') ? -12 : 0,
            Ascent: ascent, Descent: descent, CapHeight: 729, StemV: style.startsWith('Bold') ? 140 : 88, FontFile2: file,
        })),
    })) font.set(N(key), doc.context.obj(value as never));
    return true;
};

const showsText = (content: Uint8Array): { ink: boolean; fonts: Set<string> } => {
    let ink = false;
    const fonts = new Set<string>();
    let recent: string[] = [];
    for (const { text } of tokens(content)) {
        if (text === 'k' || text === 'K' || ((text === 'cs' || text === 'CS') && recent[recent.length - 1] === '/DeviceCMYK')) ink = true;
        if (text === 'Tf') fonts.add(N(recent[recent.length - 2]?.slice(1) ?? '').decodeText());
        recent = [...recent.slice(-3), text];
    }
    return { ink, fonts };
};

/** Why a page cannot stay as it is, or null when it can. Fonts that can be embedded are embedded on the way. */
const problemOf = async (doc: PDFDocument, page: PDFPage, cache: Parameters<typeof embedSans>[2]): Promise<string | null> => {
    for (const { dict, content } of resourcesOf(doc, page)) {
        const { ink, fonts } = showsText(content);
        if (ink) return 'ink';
        for (const [key, ref] of dict.lookupMaybe(N('Font'), PDFDict)?.entries() ?? []) {
            const font = doc.context.lookup(ref);
            if (font instanceof PDFDict && fonts.has(key.decodeText()) && !isEmbedded(font) && !(await embedSans(doc, font, cache))) return 'font';
        }
        for (const [, ref] of dict.lookupMaybe(N('ColorSpace'), PDFDict)?.entries() ?? []) if (usesInk(doc, ref)) return 'ink';
        for (const [, ref] of dict.lookupMaybe(N('Shading'), PDFDict)?.entries() ?? []) {
            const shading = doc.context.lookup(ref);
            const inner = shading instanceof PDFStream ? shading.dict : shading;
            if (inner instanceof PDFDict && usesInk(doc, inner.get(N('ColorSpace')))) return 'ink';
        }
        for (const [, ref] of dict.lookupMaybe(N('Pattern'), PDFDict)?.entries() ?? []) {
            const shading = doc.context.lookup(ref);
            const inner = shading instanceof PDFDict ? shading.lookup(N('Shading')) : undefined;
            const shade = inner instanceof PDFStream ? inner.dict : inner;
            if (shade instanceof PDFDict && usesInk(doc, shade.get(N('ColorSpace')))) return 'ink';
        }
        for (const [, ref] of dict.lookupMaybe(N('XObject'), PDFDict)?.entries() ?? []) {
            const object = doc.context.lookup(ref);
            if (!(object instanceof PDFStream)) continue;
            const kind = nameText(object.dict.lookup(N('Subtype')));
            if (kind === 'PS' || object.dict.has(N('Ref')) || object.dict.has(N('PS'))) return 'script';
            if (kind === 'Image') {
                if (usesInk(doc, object.dict.get(N('ColorSpace')))) return 'ink';
                const filter = object.dict.lookup(N('Filter'))?.toString() ?? '';
                // JPEG 2000 has its own strict rules here, so those pages become pictures.
                if (filter.includes('JPXDecode')) return 'image';
                for (const key of ['Alternates', 'OPI']) object.dict.delete(N(key));
                object.dict.set(N('Interpolate'), PDFBool.False);
            }
            object.dict.delete(N('OPI'));
        }
        for (const [, ref] of dict.lookupMaybe(N('ExtGState'), PDFDict)?.entries() ?? []) {
            const state = doc.context.lookup(ref);
            if (state instanceof PDFDict) for (const key of ['TR', 'TR2', 'HTP', 'HT']) state.delete(N(key));
        }
        for (const [, group] of [[null, page.node.lookup(N('Group'))]] as const)
            if (group instanceof PDFDict && usesInk(doc, group.get(N('CS')))) group.set(N('CS'), N('DeviceRGB'));
    }
    return null;
};

/** What an object refers to that pdf-lib could not read and keeps as plain bytes. */
const refsInside = (object: PDFInvalidObject): PDFRef[] => {
    const bytes = new Uint8Array(object.sizeInBytes());
    object.copyBytesInto(bytes, 0);
    return [...new TextDecoder('latin1').decode(bytes).matchAll(/(\d{1,10})[\s\0]+(\d{1,5})[\s\0]+R(?![A-Za-z])/g)].map(([, number, generation]) => PDFRef.of(Number(number), Number(generation)));
};

/** Every object that something in the file still refers to, each one once. */
const objectsInUse = ({ context }: PDFDocument): Set<PDFObject> => {
    const used = new Set<PDFObject>();
    const open: (PDFObject | undefined)[] = Object.values(context.trailerInfo);
    while (open.length > 0) {
        const object = open.pop();
        if (!object || used.has(object)) continue;
        used.add(object);
        if (object instanceof PDFRef) open.push(context.lookup(object));
        else if (object instanceof PDFStream) open.push(object.dict);
        else if (object instanceof PDFDict) object.values().forEach((value) => open.push(value));
        else if (object instanceof PDFArray) object.asArray().forEach((value) => open.push(value));
        else if (object instanceof PDFInvalidObject) refsInside(object).forEach((ref) => open.push(ref));
    }
    return used;
};

/** The data of a file specification, when the file is attached and not only named. */
const dataOf = (file: PDFDict): PDFStream | undefined => {
    const data = file.lookup(N('EF'));
    // A font or a picture on a page can have the name EF too.
    return data instanceof PDFDict ? ['F', 'UF', 'DOS', 'Mac', 'Unix'].map((key) => data.lookup(N(key))).find((stream) => stream instanceof PDFStream) as PDFStream | undefined : undefined;
};

/**
 * Files attached to the document, to a page or to a note. Found by their data and not by the lists that name them,
 * because those can be broken.
 */
const attachedFiles = (doc: PDFDocument): PDFDict[] => [...objectsInUse(doc)].filter((object): object is PDFDict => object instanceof PDFDict && Boolean(dataOf(object)));

/** pdf-lib saves every object it has read, so what was taken out would still be in the file for anyone who looks. */
const dropUnused = async (doc: PDFDocument) => {
    // Pages, pictures, notes and parts of the structure can still refer to an attached file. So its data, its names and its description go.
    for (const file of attachedFiles(doc)) for (const key of ['EF', 'RF', 'F', 'UF', 'DOS', 'Mac', 'Unix', 'Desc', 'CI', 'Thumb']) file.delete(N(key));
    await doc.flush();
    const used = objectsInUse(doc);
    for (const [ref] of doc.context.enumerateIndirectObjects()) if (!used.has(ref)) doc.context.delete(ref);
};

const ALLOWED_ACTIONS = new Set(['GoTo', 'GoToR', 'GoToE', 'Thread', 'URI', 'Named', 'SubmitForm']);
const ALLOWED_NAMED = new Set(['NextPage', 'PrevPage', 'FirstPage', 'LastPage']);
const ALLOWED_ANNOTATIONS = new Set(['Text', 'Link', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine', 'Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Stamp', 'Caret', 'Ink', 'Popup', 'Widget', 'PrinterMark', 'TrapNet', 'Watermark', 'Redact']);

const cleanAnnotations = (doc: PDFDocument, page: PDFPage): number => {
    const list = page.node.Annots();
    if (!list) return 0;
    let removed = 0;
    for (let index = list.size() - 1; index >= 0; index -= 1) {
        const annotation = doc.context.lookupMaybe(list.get(index), PDFDict);
        const kind = nameText(annotation?.lookup(N('Subtype')));
        const appearance = annotation?.lookupMaybe(N('AP'), PDFDict);
        const flags = annotation?.lookupMaybe(N('F'), PDFNumber)?.asNumber() ?? 0;
        const [x1, y1, x2, y2] = annotation?.lookupMaybe(N('Rect'), PDFArray)?.asArray().map((value) => (value instanceof PDFNumber ? value.asNumber() : 0)) ?? [0, 0, 0, 0];
        const empty = x1 === x2 || y1 === y2;
        // Hidden annotations are not allowed, and visible ones must bring their own drawing.
        if (!annotation || !ALLOWED_ANNOTATIONS.has(kind) || (flags & 0x23) !== 0 || (!appearance?.lookup(N('N')) && kind !== 'Popup' && kind !== 'Link' && !empty)) {
            list.remove(index);
            removed += 1;
            continue;
        }
        if (kind !== 'Popup') annotation.set(N('F'), PDFNumber.of(4 | (kind === 'Text' ? 24 : 0)));
        for (const key of ['AA', ...(kind === 'Widget' ? ['A'] : [])]) annotation.delete(N(key));
        const isButton = nameText(annotation.lookup(N('FT'))) === 'Btn' || nameText(annotation.lookupMaybe(N('Parent'), PDFDict)?.lookup(N('FT'))) === 'Btn';
        if (appearance) {
            for (const key of ['D', 'R']) appearance.delete(N(key));
            const normal = appearance.lookup(N('N'));
            if (kind === 'Widget' && isButton && normal instanceof PDFStream) appearance.set(N('N'), doc.context.obj({ Off: appearance.get(N('N')) as PDFRef }));
            if (!(kind === 'Widget' && isButton) && normal instanceof PDFDict) {
                const state = annotation.lookup(N('AS'));
                const shown = state instanceof PDFName ? normal.get(state) : normal.values()[0];
                if (shown) appearance.set(N('N'), shown);
                annotation.delete(N('AS'));
            }
        }
    }
    return removed;
};

/** Takes out scripts, launch commands and every other action that a file for the archive may not hold. */
const cleanActions = (doc: PDFDocument) => {
    for (const [, object] of doc.context.enumerateIndirectObjects()) {
        const dict = object instanceof PDFStream ? object.dict : object;
        if (!(dict instanceof PDFDict)) continue;
        const action = dict.lookup(N('A'));
        if (action instanceof PDFDict && action.has(N('S'))) {
            const kind = nameText(action.lookup(N('S')));
            if (!ALLOWED_ACTIONS.has(kind) || (kind === 'Named' && !ALLOWED_NAMED.has(nameText(action.lookup(N('N')))))) dict.delete(N('A'));
            else action.delete(N('Next'));
        }
        if (dict.has(N('AA')) && (dict.has(N('FT')) || dict.has(N('Type')))) dict.delete(N('AA'));
    }
};

/** LZW is not allowed; the same data is stored with Flate. */
const replaceLzw = (doc: PDFDocument) => {
    for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
        if (!(object instanceof PDFRawStream) || !object.dict.lookup(N('Filter'))?.toString().includes('LZW')) continue;
        const plain = decodePDFRawStream(object).decode();
        const extra = Object.fromEntries(object.dict.entries().filter(([key]) => !['Filter', 'DecodeParms', 'Length'].includes(key.decodeText())).map(([key, value]) => [key.decodeText(), value]));
        doc.context.assign(ref, doc.context.flateStream(plain, extra as never));
    }
};

const escapeXml = (text: string) => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');

const metadataXml = (doc: PDFDocument, now: Date): string => {
    const stamp = (date: Date) => `${date.toISOString().slice(0, 19)}Z`;
    const read = <T>(get: () => T | undefined): T | undefined => { try { return get(); } catch { return undefined; } };
    const title = read(() => doc.getTitle());
    const author = read(() => doc.getAuthor());
    const subject = read(() => doc.getSubject());
    const keywords = read(() => doc.getKeywords());
    const creator = read(() => doc.getCreator());
    const created = read(() => doc.getCreationDate()) ?? now;
    return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<pdfaid:part>2</pdfaid:part>
<pdfaid:conformance>B</pdfaid:conformance>
<dc:format>application/pdf</dc:format>
${title ? `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(title)}</rdf:li></rdf:Alt></dc:title>\n` : ''}${author ? `<dc:creator><rdf:Seq><rdf:li>${escapeXml(author)}</rdf:li></rdf:Seq></dc:creator>\n` : ''}${subject ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(subject)}</rdf:li></rdf:Alt></dc:description>\n` : ''}${keywords ? `<pdf:Keywords>${escapeXml(keywords)}</pdf:Keywords>\n` : ''}${creator ? `<xmp:CreatorTool>${escapeXml(creator)}</xmp:CreatorTool>\n` : ''}<pdf:Producer>PDFSuite</pdf:Producer>
<xmp:CreateDate>${stamp(created)}</xmp:CreateDate>
<xmp:ModifyDate>${stamp(now)}</xmp:ModifyDate>
<xmp:MetadataDate>${stamp(now)}</xmp:MetadataDate>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
${`${' '.repeat(99)}\n`.repeat(20)}<?xpacket end="w"?>`;
};

export const convertToPdfa = async (bytes: Uint8Array, options: PdfToPdfaOptions, onPage: (done: number, total: number) => void = () => { }, signal?: AbortSignal) => {
    const doc = await loadUnprotectedPdf(bytes);
    const { context, catalog } = doc;
    const now = new Date();
    const layouts = pageLayoutsOf(doc);
    const pages = doc.getPages();
    const view = await openPdfjs(bytes);
    const pictured: Record<string, number> = {};
    // An invoice names its data in two places.
    const filesRemoved = new Set(attachedFiles(doc).map(dataOf)).size;
    let annotationsRemoved = 0;
    try {
        replaceLzw(doc);
        const cache: Parameters<typeof embedSans>[2] = new Map();
        for (let index = 0; index < pages.length; index += 1) {
            throwIfAborted(signal);
            onPage(index, pages.length);
            annotationsRemoved += cleanAnnotations(doc, pages[index]);
            for (const key of ['AA', 'PieceInfo', 'Metadata', 'PresSteps', 'Thumb']) pages[index].node.delete(N(key));
            const problem = await problemOf(doc, pages[index], cache);
            if (!problem) continue;
            const page = await view.getPage(index + 1);
            const words = await wordsOnPage(page);
            await replaceByPicture(doc, pages[index], layouts[index], page, words, { dpi: options.dpi });
            pictured[problem] = (pictured[problem] ?? 0) + 1;
        }
    } finally {
        await view.destroy();
    }

    cleanActions(doc);
    for (const key of ['AA', 'OpenAction', 'Requirements', 'NeedsRendering', 'Perms', 'Legal', 'PieceInfo', 'Collection', 'Metadata', 'OutputIntents']) catalog.delete(N(key));
    const names = catalog.lookup(N('Names'));
    if (names instanceof PDFDict) for (const key of ['JavaScript', 'EmbeddedFiles', 'AlternatePresentations', 'Renditions']) names.delete(N(key));
    else catalog.delete(N('Names'));
    const form = catalog.lookupMaybe(N('AcroForm'), PDFDict);
    for (const key of ['XFA', 'NeedAppearances']) form?.delete(N(key));
    const layers = catalog.lookupMaybe(N('OCProperties'), PDFDict);
    if (layers) {
        const configs = [layers.lookup(N('D')), ...(layers.lookupMaybe(N('Configs'), PDFArray)?.asArray().map((ref) => context.lookup(ref)) ?? [])];
        configs.forEach((config, index) => {
            if (!(config instanceof PDFDict)) return;
            config.delete(N('AS'));
            if (!config.has(N('Name'))) config.set(N('Name'), PDFString.of(index === 0 ? 'Default' : `View ${index}`));
        });
    }

    const profile = context.register(context.flateStream(srgbProfile(), { N: 3 }));
    catalog.set(N('OutputIntents'), context.obj([{
        Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'), Info: PDFString.of('sRGB IEC61966-2.1'),
        RegistryName: PDFString.of('http://www.color.org'), DestOutputProfile: profile,
    }]));
    doc.setProducer('PDFSuite');
    if (!doc.getCreationDate()) doc.setCreationDate(now);
    doc.setModificationDate(now);
    const xml = new TextEncoder().encode(metadataXml(doc, now));
    catalog.set(N('Metadata'), context.register(PDFRawStream.of(context.obj({ Type: 'Metadata', Subtype: 'XML', Length: xml.length }) as PDFDict, xml)));
    catalog.delete(N('Version'));
    const id = PDFHexString.of(Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase());
    context.trailerInfo.ID = context.obj([id, id]);
    await dropUnused(doc);

    return { bytes: await savePdf(doc, { updateFieldAppearances: false }), pictured, annotationsRemoved, filesRemoved };
};

export const run: Operation<PdfToPdfaOptions> = async (files, options, context) => {
    const notes: string[] = [];
    const result = await eachFile(files, context, 'Converting', async (file, _index, report) => {
        const { bytes, pictured, annotationsRemoved, filesRemoved } = await convertToPdfa(await readBytes(file), options, (done, total) => report(done / total, `Checking page ${done + 1} of ${total}`), context.signal);
        const pages = Object.values(pictured).reduce((sum, value) => sum + value, 0);
        const reasons = [pictured.font && 'fonts that are missing from the file', pictured.ink && 'printing inks', (pictured.image || pictured.script) && 'content the standard does not allow'].filter(Boolean).join(' and ');
        if (filesRemoved > 0) notes.push(`${file.name}: ${count(filesRemoved, 'attached file was', 'attached files were')} left out. PDF/A-2b allows almost no attachments, so keep the original PDF as well.`);
        if (pages > 0) notes.push(`${file.name}: ${pages === 1 ? '1 page uses' : `${pages} pages use`} ${reasons}, so ${pages === 1 ? 'it was' : 'they were'} stored as a picture with searchable text.`);
        if (annotationsRemoved > 0) notes.push(`${file.name}: ${annotationsRemoved === 1 ? '1 hidden or unsupported note was' : `${annotationsRemoved} hidden or unsupported notes were`} removed.`);
        return pdfOutput(file.name, 'pdfa', bytes);
    });
    return { ...result, warnings: [...result.warnings, ...notes], facts: [{ label: 'Format', value: 'PDF/A-2b' }] };
};
