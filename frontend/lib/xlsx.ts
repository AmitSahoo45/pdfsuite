import { createZipBlob } from '@/service/zipService';

/** A small XLSX writer: numbers, dates, currencies, merged cells and column widths. Nothing else is needed here. */
export interface SheetCell {
    value: string | number;
    /** Excel number format; text cells have none. */
    format?: string;
    bold?: boolean;
    align?: 'left' | 'center' | 'right';
    border?: boolean;
    columnSpan?: number;
    rowSpan?: number;
}

export interface Sheet {
    name: string;
    rows: (SheetCell | null)[][];
}

const xml = (text: string): string => text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const columnName = (index: number): string => {
    let name = '';
    for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
    return name;
};

const sheetName = (name: string, taken: Set<string>): string => {
    const clean = name.replace(/[\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet';
    let result = clean;
    for (let copy = 2; taken.has(result.toLowerCase()); copy += 1) result = `${clean.slice(0, 27)} ${copy}`;
    taken.add(result.toLowerCase());
    return result;
};

export const writeXlsx = async (sheets: Sheet[]): Promise<Uint8Array> => {
    const formats: string[] = [];
    const styles: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    const styleIds = new Map<string, number>([['', 0]]);
    const styleOf = ({ format, bold, align, border }: SheetCell): number => {
        const key = [format ?? '', bold ? 'b' : '', align && align !== 'left' ? align : '', border ? 'x' : ''].join('|');
        if (key === '|||') return 0;
        const known = styleIds.get(key);
        if (known !== undefined) return known;
        let formatId = 0;
        if (format) {
            if (!formats.includes(format)) formats.push(format);
            formatId = 164 + formats.indexOf(format);
        }
        styles.push(`<xf numFmtId="${formatId}" fontId="${bold ? 1 : 0}" fillId="0" borderId="${border ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"${align && align !== 'left' ? ` horizontal="${align}"` : ''}/></xf>`);
        styleIds.set(key, styles.length - 1);
        return styles.length - 1;
    };

    const taken = new Set<string>();
    const names = sheets.map((sheet) => sheetName(sheet.name, taken));
    const files: { filename: string; data: string }[] = sheets.map((sheet, index) => {
        const merges: string[] = [];
        const widths: number[] = [];
        const rows = sheet.rows.map((row, y) => {
            const cells = row.map((cell, x) => {
                if (!cell) return '';
                const at = `${columnName(x)}${y + 1}`;
                const wide = cell.columnSpan ?? 1;
                const tall = cell.rowSpan ?? 1;
                if (wide > 1 || tall > 1) merges.push(`${at}:${columnName(x + wide - 1)}${y + tall}`);
                else widths[x] = Math.max(widths[x] ?? 0, typeof cell.value === 'number' ? String(cell.value.toFixed(2)).length + 4 : Math.max(...cell.value.split('\n').map((line) => line.length)) + 1);
                const style = styleOf(cell);
                if (cell.value === '') return style ? `<c r="${at}" s="${style}"/>` : '';
                if (typeof cell.value === 'number') return `<c r="${at}" s="${style}"><v>${cell.value}</v></c>`;
                return `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(cell.value.slice(0, 32_767))}</t></is></c>`;
            }).join('');
            return cells ? `<row r="${y + 1}">${cells}</row>` : '';
        }).join('');
        const columns = Array.from(widths, (width, x) => `<col min="${x + 1}" max="${x + 1}" width="${Math.min(60, Math.max(8, width ?? 8))}" customWidth="1"/>`).join('');
        return {
            filename: `xl/worksheets/sheet${index + 1}.xml`,
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${columns ? `<cols>${columns}</cols>` : ''}<sheetData>${rows}</sheetData>${merges.length > 0 ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : ''}</worksheet>`,
        };
    });

    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const relations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const packaged = 'http://schemas.openxmlformats.org/package/2006/relationships';
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
    files.unshift(
        { filename: '[Content_Types].xml', data: `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>` },
        { filename: '_rels/.rels', data: `${head}<Relationships xmlns="${packaged}"><Relationship Id="rId1" Type="${relations}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
        { filename: 'xl/workbook.xml', data: `${head}<workbook xmlns="${main}" xmlns:r="${relations}"><sheets>${names.map((name, index) => `<sheet name="${xml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>` },
        { filename: 'xl/_rels/workbook.xml.rels', data: `${head}<Relationships xmlns="${packaged}">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${relations}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${relations}/styles" Target="styles.xml"/></Relationships>` },
        { filename: 'xl/styles.xml', data: `${head}<styleSheet xmlns="${main}">${formats.length > 0 ? `<numFmts count="${formats.length}">${formats.map((format, index) => `<numFmt numFmtId="${164 + index}" formatCode="${xml(format)}"/>`).join('')}</numFmts>` : ''}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border/><border>${['left', 'right', 'top', 'bottom'].map((side) => `<${side} style="thin"><color rgb="FFBFBFBF"/></${side}>`).join('')}</border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${styles.length}">${styles.join('')}</cellXfs></styleSheet>` },
    );
    const encoder = new TextEncoder();
    const blob = createZipBlob(files.map(({ filename, data }) => ({ filename, data: encoder.encode(data) })));
    return new Uint8Array(await blob.arrayBuffer());
};
