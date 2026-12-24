import { PDFCheckBox, PDFDict, PDFDropdown, PDFName, PDFOptionList, PDFRadioGroup, PDFRef, PDFSignature, PDFTextField, type PDFDocument, type PDFField, type PDFPage } from 'pdf-lib';

import { pdfToViewport } from '@/lib/editCoords';
import { pageLayoutsOf } from '@/service/operations/shared';

export type FieldValue = string | boolean | string[];

/** One place on a page where a field shows. A field can show in several places. */
export interface FieldWidget {
    page: number;
    /** Fractions of the displayed page, from the top left. */
    x: number;
    y: number;
    width: number;
    height: number;
    /** The choice this circle of a radio group stands for. */
    option?: string;
}

export interface FormFieldInfo {
    name: string;
    label: string;
    kind: 'text' | 'checkbox' | 'radio' | 'dropdown' | 'list' | 'signature';
    value: FieldValue;
    options: string[];
    multiline: boolean;
    readOnly: boolean;
    required: boolean;
    maxLength?: number;
    widgets: FieldWidget[];
}

const pageOfWidget = (doc: PDFDocument, pages: PDFPage[], widget: PDFDict, ref: PDFRef | undefined): number => {
    const own = widget.get(PDFName.of('P'));
    const direct = pages.findIndex((page) => page.ref === own);
    if (direct >= 0) return direct;
    return pages.findIndex((page) => page.node.Annots()?.asArray().some((entry) => entry === ref || doc.context.lookup(entry) === widget));
};

const kindOf = (field: PDFField): FormFieldInfo['kind'] | null => {
    if (field instanceof PDFTextField) return 'text';
    if (field instanceof PDFCheckBox) return 'checkbox';
    if (field instanceof PDFRadioGroup) return 'radio';
    if (field instanceof PDFDropdown) return 'dropdown';
    if (field instanceof PDFOptionList) return 'list';
    if (field instanceof PDFSignature) return 'signature';
    return null;
};

const valueOf = (field: PDFField): FieldValue => {
    if (field instanceof PDFTextField) return field.getText() ?? '';
    if (field instanceof PDFCheckBox) return field.isChecked();
    if (field instanceof PDFRadioGroup) return field.getSelected() ?? '';
    if (field instanceof PDFDropdown) return field.getSelected()[0] ?? '';
    if (field instanceof PDFOptionList) return field.getSelected();
    return '';
};

/** Whether this is an Adobe LiveCycle form. Ask before readFormFields() or getForm(), which take that part out. */
export const hasXfa = (doc: PDFDocument): boolean =>
    doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)?.has(PDFName.of('XFA')) ?? false;

export const readFormFields = (doc: PDFDocument): FormFieldInfo[] => {
    if (!doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)) return [];
    const pages = doc.getPages();
    const layouts = pageLayoutsOf(doc);
    const result: FormFieldInfo[] = [];
    for (const field of doc.getForm().getFields()) {
        const kind = kindOf(field);
        if (!kind) continue;
        const read = <T>(get: () => T, fallback: T): T => { try { return get(); } catch { return fallback; } };
        const options = field instanceof PDFRadioGroup || field instanceof PDFDropdown || field instanceof PDFOptionList ? read(() => field.getOptions(), []) : [];
        const widgets = field.acroField.getWidgets().flatMap((widget, index): FieldWidget[] => {
            const page = pageOfWidget(doc, pages, widget.dict, doc.context.getObjectRef(widget.dict));
            if (page < 0) return [];
            const layout = layouts[page];
            const box = widget.getRectangle();
            const a = pdfToViewport(layout, box.x, box.y);
            const b = pdfToViewport(layout, box.x + box.width, box.y + box.height);
            return [{
                page, x: Math.min(a.x, b.x) / layout.width, y: Math.min(a.y, b.y) / layout.height, width: Math.abs(a.x - b.x) / layout.width, height: Math.abs(a.y - b.y) / layout.height,
                ...(kind === 'radio' ? { option: options[index] } : {}),
            }];
        });
        const alternate = field.acroField.dict.lookup(PDFName.of('TU')) as { decodeText?: () => string } | undefined;
        const name = field.getName();
        result.push({
            name, label: alternate?.decodeText?.().trim() || name.split('.').pop()!.replace(/\[\d+\]$/, '').replace(/[_-]+/g, ' '),
            kind, value: read(() => valueOf(field), ''), options, widgets,
            multiline: field instanceof PDFTextField && field.isMultiline(), readOnly: field.isReadOnly(), required: field.isRequired(),
            maxLength: field instanceof PDFTextField ? field.getMaxLength() : undefined,
        });
    }
    return result;
};
