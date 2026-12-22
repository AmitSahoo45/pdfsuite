import JSZip from 'jszip';

import { scriptsIn } from './scriptFonts';
import { writeXlsx } from './xlsx';

const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

const decodeText = (bytes: Uint8Array): string => {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('windows-1252').decode(bytes);
    }
};

/** Writing systems a document needs fonts for, so that only those fonts are loaded. */
export const scriptsInFile = async (bytes: Uint8Array, name: string): Promise<string[]> => {
    if (isZip(bytes)) {
        const zip = await JSZip.loadAsync(bytes);
        const parts = Object.values(zip.files).filter((entry) => !entry.dir && /(\.xml)$/i.test(entry.name) && !/theme|styles|fontTable|settings|docProps/i.test(entry.name));
        const found = new Set<string>();
        for (const part of parts) scriptsIn(await part.async('string')).forEach((script) => found.add(script));
        return [...found];
    }
    const extension = extensionOf(name);
    if (extension === 'rtf') {
        const text = new TextDecoder('latin1').decode(bytes).replace(/\\u(-?\d+)/g, (_, code: string) => String.fromCharCode(Number(code) & 0xffff));
        return scriptsIn(text.replace(/[\u0080-\u00ff]/g, ''));
    }
    if (['csv', 'tsv', 'txt'].includes(extension)) return scriptsIn(decodeText(bytes));
    // Old binary formats keep text as UTF-16. Several letters of a script in a row are text, single ones are chance.
    const text = new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length - (bytes.length % 2)));
    const runs = text.match(/[\u0590-\u0dff\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]{6,}/g) ?? [];
    return scriptsIn(runs.join(' '));
};

export interface SheetFit {
    fit: 'width' | 'page' | 'none';
    orientation: 'keep' | 'portrait' | 'landscape';
}

const LATER = ['headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'];

/** Changes the print settings of one worksheet. */
export const fitWorksheet = (xml: string, { fit, orientation }: SheetFit): string => {
    const opening = xml.match(/<((?:\w+:)?)worksheet\b[^>]*>/);
    if (!opening) return xml;
    const p = opening[1];
    let result = xml;
    if (fit !== 'none') {
        const flag = `<${p}pageSetUpPr fitToPage="1"/>`;
        result = result.replace(new RegExp(`<${p}pageSetUpPr\\b[^>]*/>`), '');
        const closed = new RegExp(`<${p}sheetPr\\b([^>]*?)/>`);
        if (result.includes(`</${p}sheetPr>`)) result = result.replace(`</${p}sheetPr>`, `${flag}</${p}sheetPr>`);
        else if (closed.test(result)) result = result.replace(closed, `<${p}sheetPr$1>${flag}</${p}sheetPr>`);
        else result = result.replace(opening[0], `${opening[0]}<${p}sheetPr>${flag}</${p}sheetPr>`);
    }
    const setup = result.match(new RegExp(`<${p}pageSetup\\b([^>]*?)/>`));
    const drop = [...(fit === 'none' ? [] : ['fitToWidth', 'fitToHeight', 'scale']), ...(orientation === 'keep' ? [] : ['orientation'])];
    const kept = (setup?.[1] ?? '').replace(new RegExp(`\\s(${['r:id', ...drop].join('|')})="[^"]*"`, 'g'), '');
    const next = `<${p}pageSetup${kept}${fit === 'none' ? '' : ` fitToWidth="1" fitToHeight="${fit === 'page' ? 1 : 0}"`}${orientation === 'keep' ? '' : ` orientation="${orientation}"`}/>`;
    if (setup) return result.replace(setup[0], next);
    const margins = result.match(new RegExp(`<${p}pageMargins\\b[^>]*/>`));
    if (margins) return result.replace(margins[0], `${margins[0]}${next}`);
    const at = result.search(new RegExp(`<${p}(?:${LATER.join('|')})\\b|</${p}worksheet>`));
    return at < 0 ? result : result.slice(0, at) + next + result.slice(at);
};

export const fitWorkbook = async (bytes: Uint8Array, settings: SheetFit): Promise<Uint8Array> => {
    if (settings.fit === 'none' && settings.orientation === 'keep') return bytes;
    const zip = await JSZip.loadAsync(bytes);
    for (const entry of Object.values(zip.files))
        if (/^xl\/worksheets\/[^/]+\.xml$/i.test(entry.name)) zip.file(entry.name, fitWorksheet(await entry.async('string'), settings));
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
};

/** Splits CSV text into rows. Quoted fields may hold separators and line breaks. */
export const parseCsv = (text: string): string[][] => {
    const source = text.replace(/^\ufeff/, '').replace(/^sep=(.)\r?\n/i, '');
    const firstLine = source.slice(0, (source.search(/\r?\n/) + 1 || source.length + 1) - 1);
    const separator = [',', ';', '\t', '|'].map((mark) => [mark, firstLine.split(mark).length] as const).sort((a, b) => b[1] - a[1])[0][0];
    const rows: string[][] = [[]];
    let field = '';
    let quoted = false;
    for (let at = 0; at < source.length; at += 1) {
        const letter = source[at];
        if (quoted) {
            if (letter === '"' && source[at + 1] === '"') { field += '"'; at += 1; }
            else if (letter === '"') quoted = false;
            else field += letter;
        } else if (letter === '"' && field === '') quoted = true;
        else if (letter === separator) { rows[rows.length - 1].push(field); field = ''; }
        else if (letter === '\n') { rows[rows.length - 1].push(field.replace(/\r$/, '')); field = ''; rows.push([]); }
        else field += letter;
    }
    if (field || rows[rows.length - 1].length > 0) rows[rows.length - 1].push(field);
    else rows.pop();
    return rows;
};

export const csvToXlsx = (bytes: Uint8Array, name: string): Promise<Uint8Array> => {
    const rows = parseCsv(decodeText(bytes));
    if (rows.length === 0) throw new Error(`${name} is empty.`);
    // Values stay as they are written: numbers only move to the right.
    return writeXlsx([{ name: name.replace(/\.[^.]+$/, ''), rows: rows.map((row) => row.map((value) => (value ? { value, align: /^[-+(]?[\p{Sc}]?\s?[\d.,\s]+%?\)?$/u.test(value.trim()) && /\d/.test(value) ? 'right' as const : undefined } : null))) }]);
};
