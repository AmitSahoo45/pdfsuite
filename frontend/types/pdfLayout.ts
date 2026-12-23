/** Page content as people see it: all boxes are in points from the top left corner of the displayed page. */
export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface TextStyle {
    font: string;
    size: number;
    bold: boolean;
    italic: boolean;
    mono: boolean;
    color: string;
}

export interface TextRun extends Box {
    text: string;
    style: TextStyle;
    baseline: number;
    /** Clockwise angle in degrees, only on rotated text. */
    angle?: number;
}

/** Runs that stand side by side without a column-sized gap. */
export interface TextLine extends Box {
    runs: TextRun[];
    baseline: number;
    size: number;
}

export interface ListMark {
    ordered: boolean;
    marker: string;
    level: number;
}

export interface ParagraphBlock {
    kind: 'paragraph';
    box: Box;
    runs: TextRun[];
    lines: TextLine[];
    align: 'left' | 'center' | 'right' | 'justify';
    /** 1 to 4 for headings, 0 for body text. */
    heading: number;
    list: ListMark | null;
    size: number;
    /** Colour of the filled box behind the text. */
    fill?: string;
    /** That filled box. */
    fillBox?: Box;
}

export interface TableCell {
    runs: TextRun[];
    text: string;
    box: Box;
    columnSpan: number;
    rowSpan: number;
    align: 'left' | 'center' | 'right';
    fill?: string;
}

export interface TableBlock {
    kind: 'table';
    box: Box;
    /** Column edges, one more than there are columns. */
    columns: number[];
    /** A null cell is covered by a spanning neighbour. */
    rows: (TableCell | null)[][];
    ruled: boolean;
}

export interface FigureBlock {
    kind: 'figure';
    box: Box;
}

export type LayoutBlock = ParagraphBlock | TableBlock | FigureBlock;

/** A horizontal slice of the page with one or more columns. */
export interface LayoutBand {
    columns: LayoutBlock[][];
}

export interface PageContent {
    pageIndex: number;
    width: number;
    height: number;
    bands: LayoutBand[];
    header: ParagraphBlock[];
    footer: ParagraphBlock[];
    /** Text drawn at an angle, such as stamps and side notes. */
    rotated: TextRun[];
    characters: number;
    /** Every line of the page, also those inside figures. */
    lines?: TextLine[];
}
